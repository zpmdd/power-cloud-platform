"""停服的 SQLite 业务库副本。按主键封存内容摘要，按文件块离线重建。"""
import argparse
import json
import os
import shutil
import sqlite3
import struct
import sys
import tempfile
import time
from contextlib import closing, contextmanager
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import check_business_restore as business
import check_training_restore as training
from restore_support import Mismatch, independent, require, snapshot, snapshot_state


FORMAT = "business-manifest-v1"
MAGIC = b"PCDIFF01"
HEADER = struct.Struct(">8sQ32sQ32s")
NUMBER = struct.Struct(">Q")
BLOCK = 4096
DIGEST = sha256().digest_size
SIDECARS = ("-wal", "-shm", "-journal")


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


def file_hash(path):
    digest = sha256()
    with path.open("rb") as stream:
        for part in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(part)
    return digest.digest()


def table_hash(db, name, keys):
    # 固定列数和顺序。用类型及长度分隔字段，区别空值、文本、数值与二进制原件。
    digest = sha256()
    count = 0
    for row in business.keyed_rows(db, name, keys):
        count += 1
        for value in row:
            if value is None:
                digest.update(b"n")
            elif isinstance(value, int):
                digest.update(b"i" + struct.pack(">q", value))
            elif isinstance(value, float):
                digest.update(b"f" + struct.pack(">d", value))
            else:
                text = isinstance(value, str)
                data = value.encode("utf-8") if text else value
                digest.update(b"t" if text else b"b")
                digest.update(NUMBER.pack(len(data)))
                digest.update(data)
    return {"rows": count, "sha256": digest.hexdigest()}


def inventory(path):
    """清单只留表级汇总。表名、主键及结构从配套程序的内存库取得。"""
    with snapshot(path) as (db, mode, _), closing(sqlite3.connect(":memory:")) as template:
        template.row_factory = sqlite3.Row
        business.initialize_business(template)
        schema = business.schema(template)
        require(business.schema(db) == schema, "业务库结构不匹配，请使用配套版本")
        require(not db.execute("PRAGMA foreign_key_check").fetchone(), "业务库外键检查未通过")
        business.check_register_attachments(db)
        business.check_project_records(db)
        training.inspect(path)
        tables = {}
        for kind, name, _, _ in schema:
            if kind != "table":
                continue
            columns = template.execute(f'PRAGMA table_info("{name}")')
            keys = [c["cid"] for c in sorted(columns, key=lambda c: c["pk"]) if c["pk"]]
            if name == "sqlite_sequence":
                keys = [0]
            require(keys, "业务表缺少可核对的主键")
            tables[name] = table_hash(db, name, keys)
        return {
            "format": FORMAT,
            "mode": "account" if mode else "demo",
            "userVersion": db.execute("PRAGMA user_version").fetchone()[0],
            "schema": sha256(canonical(schema)).hexdigest(),
            "tables": tables,
            "file": {"bytes": path.stat().st_size, "sha256": file_hash(path).hex()},
        }


def load_manifest(path):
    invalid = "清单损坏或版本不支持"
    require(path.stat().st_size <= 1024 * 1024, invalid)
    data = path.read_bytes()
    try:
        payload = json.loads(data)
    except ValueError:
        raise Mismatch(invalid) from None
    require(isinstance(payload, dict) and payload.get("format") == FORMAT
            and isinstance(payload.get("tables"), dict) and isinstance(payload.get("file"), dict), invalid)
    checksum = payload.pop("checksum", None)
    require(checksum == sha256(canonical(payload)).hexdigest()
            and data == canonical(dict(payload, checksum=checksum)) + b"\n", invalid)
    return payload


def compatible(left, right):
    require(all(left[k] == right[k] for k in ("mode", "userVersion", "schema")),
            "业务模式、版本标记或结构不一致")


def verify_file(path, expected, exact=False):
    current = inventory(path)
    compatible(current, expected)
    actual = current.pop("file")
    for name, content in current["tables"].items():
        require(expected["tables"].get(name) == content, f"{name} 与外置清单不一致")
    require(canonical(current) == canonical({k: v for k, v in expected.items() if k != "file"}),
            "业务库模式、版本或结构与清单不一致")
    identical = actual == expected["file"]
    require(identical or not exact, "文件与目标清单不一致，请核对基线和增量是否齐全")
    return identical


@contextmanager
def stable(paths):
    """要求停止写入。发布前再查文件及伴随日志，读取中变动的输入不能作为成果。"""
    states = {p: snapshot_state(p) for p in paths}
    yield
    require(all(snapshot_state(p) == state for p, state in states.items()), "读取期间输入发生变化")


def check_destination(path):
    require(not os.path.lexists(path), "输出已存在，请另选新文件")
    require(not path.name.endswith(SIDECARS) and not any(os.path.lexists(str(path) + s) for s in SIDECARS),
            "输出名与数据库伴随文件冲突")


@contextmanager
def publish(destination, inputs):
    # 临时文件位于同一文件系统。硬链接只在目标不存在时创建，竞态下也不会覆盖。
    destination = destination.parent.resolve(strict=True) / destination.name
    check_destination(destination)
    with tempfile.TemporaryDirectory(dir=destination.parent) as work:
        stage = Path(work) / "result"
        stage.touch(mode=0o600)
        with stable(inputs):
            yield stage
            with stage.open("rb") as stream:
                os.fsync(stream.fileno())
        check_destination(destination)
        os.link(stage, destination)


def difference(base, target, output):
    independent(base, target)
    left, right = inventory(base), inventory(target)
    compatible(left, right)
    old = bytes.fromhex(left["file"]["sha256"])
    new = bytes.fromhex(right["file"]["sha256"])
    require(old != new, "文件未变，无需生成增量")
    checksum = sha256()
    with base.open("rb") as a, target.open("rb") as b, output.open("wb") as out:
        def emit(data):
            checksum.update(data)
            out.write(data)

        emit(HEADER.pack(MAGIC, left["file"]["bytes"], old, right["file"]["bytes"], new))
        for index, part in enumerate(iter(lambda: b.read(BLOCK), b"")):
            if part != a.read(BLOCK):
                emit(NUMBER.pack(index))
                emit(part)
        out.write(checksum.digest())


def apply_delta(path, patch):
    # 只写未发布的临时副本。页尾缩短也按目标长度处理，增量中不执行任何 SQL。
    invalid = "增量缺失、损坏或格式不支持"
    checksum = sha256()
    end = patch.stat().st_size - DIGEST
    with patch.open("rb") as src, path.open("r+b") as out:
        def take(n):
            data = src.read(n)
            require(len(data) == n, invalid)
            checksum.update(data)
            return data

        magic, before, old, size, new = HEADER.unpack(take(HEADER.size))
        require(magic == MAGIC and size > 0 and size % 512 == 0 and old != new, invalid)
        require(path.stat().st_size == before and file_hash(path) == old,
                "基线不符或增量缺失、顺序不正确")
        previous, available = -1, before
        while src.tell() < end:
            index, = NUMBER.unpack(take(NUMBER.size))
            offset = BLOCK * index
            require(index > previous and offset <= available and offset < size, invalid)
            part = take(min(BLOCK, size - offset))
            out.seek(offset)
            out.write(part)
            available = max(available, offset + len(part))
            previous = index
        require(src.tell() == end and src.read(DIGEST) == checksum.digest() and size <= available, invalid)
        out.truncate(size)
    require(file_hash(path) == new, "增量重建后的文件摘要不符")


def execute(args):
    action = args.action
    try:
        paths = [p.resolve(strict=True) for p in args.files]
        manifest = args.manifest.resolve(strict=True) if args.manifest else None
    except FileNotFoundError:
        raise Mismatch("缺少输入文件，请核对业务副本、清单和所需增量") from None
    if action == "verify":
        with stable([manifest, *paths]):
            require(len({snapshot_state(p)[:2] for p in paths}) == len(paths), "请提供各自独立的副本")
            expected = load_manifest(manifest)
            failures = []
            for number, source in enumerate(paths, 1):
                try:
                    same = verify_file(source, expected, args.exact)
                    print(f"副本 {number} 内容一致，文件字节" + ("相同" if same else "不同"))
                except Mismatch as exc:
                    failures.append(f"副本 {number} {exc}")
            require(not failures, "。".join(failures))
        return
    with publish(args.output, paths + ([manifest] if args.manifest else [])) as work:
        if action == "manifest":
            data = inventory(paths[0])
            checksum = sha256(canonical(data)).hexdigest()
            work.write_bytes(canonical(dict(data, checksum=checksum)) + b"\n")
        elif action == "delta":
            difference(*paths, work)
        else:
            original = inventory(paths[0])
            expected = load_manifest(manifest) if action == "restore" else original
            compatible(original, expected)
            shutil.copyfile(paths[0], work)
            for patch in paths[1:]:
                apply_delta(work, patch)
            verify_file(work, expected, exact=True)
        size = work.stat().st_size
    print(f"已生成独立文件，{size} 字节")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    for name, help_text, count in (
        ("manifest", "生成外置内容清单", 1),
        ("verify", "按外置清单核对一份或多份业务副本", "+"),
        ("full", "从单文件业务快照生成全量基线", 1),
        ("delta", "按前后两份快照生成增量", 2),
        ("restore", "按全量基线和有序增量重建新副本", "+"),
    ):
        command = commands.add_parser(name, help=help_text)
        command.add_argument("files", nargs=count, type=Path, metavar="文件")
        command.set_defaults(manifest=None)
        if name in ("verify", "restore"):
            command.add_argument("-m", "--manifest", required=True, type=Path, help="对应目标时点的外置清单")
        if name == "verify":
            command.add_argument("--exact", action="store_true", help="同时要求文件逐字节一致")
        else:
            command.add_argument("-o", "--output", required=True, type=Path, help="尚不存在的输出文件")
    args = parser.parse_args(argv)
    start = time.perf_counter()
    try:
        execute(args)
    except Mismatch as exc:
        print(f"未完成。{exc}。", file=sys.stderr)
        return 1
    except (OSError, sqlite3.Error, ValueError, KeyError, TypeError, RuntimeError, OverflowError):
        print("未完成。请核对文件、配套版本和目录读写条件。", file=sys.stderr)
        return 1
    print(f"用时 {time.perf_counter() - start:.3f} 秒")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
