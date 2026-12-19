"""停服的 SQLite 副本。离线重建业务库，按备份时点核对独立双库。"""
import argparse
import json
import os
import re
import shutil
import sqlite3
import struct
import sys
import tempfile
import time
from contextlib import closing, contextmanager
from datetime import datetime
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import check_business_restore as business
import check_training_restore as training
from restore_support import Mismatch, independent, require, snapshot, snapshot_state


FORMAT = "business-manifest-v1"
PAIR_FORMAT = "snapshot-pair-v1"
PAIR_COMMANDS = ("pair-manifest", "pair-verify", "preflight")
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
        business.check_records(db, mode)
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


def write_manifest(path, data):
    checksum = sha256(canonical(data)).hexdigest()
    path.write_bytes(canonical(dict(data, checksum=checksum)) + b"\n")


def load_manifest(path, kind=FORMAT):
    invalid = "清单损坏或版本不支持"
    require(path.stat().st_size <= 1024 * 1024, invalid)
    data = path.read_bytes()
    try:
        payload = json.loads(data)
    except ValueError:
        raise Mismatch(invalid) from None
    require(isinstance(payload, dict) and payload.get("format") == kind, invalid)
    if kind == FORMAT:
        require(isinstance(payload.get("tables"), dict) and isinstance(payload.get("file"), dict), invalid)
    checksum = payload.pop("checksum", None)
    require(checksum == sha256(canonical(payload)).hexdigest()
            and data == canonical(dict(payload, checksum=checksum)) + b"\n", invalid)
    if kind == PAIR_FORMAT:
        require(payload.keys() == {"format", "commit", "backupTime", "business", "accounts"}
                and all(isinstance(payload[k], str) and re.fullmatch(r"[0-9a-f]{64}", payload[k])
                        for k in ("business", "accounts")), "配对清单字段异常")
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


# 列名、声明类型、非空、主键位置。只核对已知格式，不调用会初始化或升级原库的账号模块。
ACCOUNT_COLUMNS = {
    "identity_accounts": (("username", "TEXT", 1, 1), ("role", "TEXT", 1, 0),
                          ("stations", "TEXT", 1, 0), ("salt", "BLOB", 1, 0),
                          ("iterations", "INTEGER", 1, 0), ("password_hash", "BLOB", 1, 0)),
    "identity_actors": (("username", "TEXT", 1, 1), ("actor_id", "TEXT", 1, 0)),
    "identity_versions": (("actor_id", "TEXT", 1, 1), ("version", "INTEGER", 1, 2),
                          ("enabled", "INTEGER", 1, 0), ("role", "TEXT", 1, 0),
                          ("stations", "TEXT", 1, 0), ("changed_at", "TEXT", 0, 0)),
}
ACCOUNT_LINKS = {
    "identity_actors": [("identity_accounts", "username", "username", "NO ACTION", "CASCADE")],
    "identity_versions": [("identity_actors", "actor_id", "actor_id", "NO ACTION", "NO ACTION")],
}


def check_account_tables(db):
    invalid = "账号库结构与支持的三表格式不符"
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")} - {"sqlite_sequence"}
    require(db.execute("PRAGMA application_id").fetchone()[0] == 0, "请提供独立的账号库快照")
    require(tables != {"identity_accounts", "identity_actors"},
            "账号库缺少版本表，暂不支持两表格式，请保留原件并核对配套程序")
    require(tables == ACCOUNT_COLUMNS.keys(), invalid)
    for table, expected in ACCOUNT_COLUMNS.items():
        cols = db.execute(f"PRAGMA table_xinfo({table})").fetchall()
        if table == "identity_versions" and len(cols) == 7:
            expected += (("hidden_pages", "TEXT", 0, 0),)
        actual = tuple((c["name"], c["type"], c["notnull"], c["pk"]) for c in cols)
        require(actual == expected and not any(c["hidden"] for c in cols), invalid)
        links = [(r["table"], r["from"], r["to"], r["on_update"], r["on_delete"])
                 for r in db.execute(f"PRAGMA foreign_key_list({table})")]
        require(links == ACCOUNT_LINKS.get(table, []), invalid)
        # SQLite 普通表允许与声明不符的存储类型。只取异常是否存在，不取行值。
        checks = [f"typeof({name}) != '{kind.lower()}'" + ("" if required else f" AND {name} IS NOT NULL")
                  for name, kind, required, _ in expected]
        require(db.execute(f"SELECT 1 FROM {table} WHERE {' OR '.join(checks)} LIMIT 1").fetchone() is None,
                "账号库字段类型不符")


def check_account_history(db):
    # 外键只校验已有的子记录，还需从账号一侧检查是否缺少映射。
    require(db.execute("""
        SELECT 1 FROM identity_accounts AS a
        LEFT JOIN identity_actors AS m ON m.username = a.username
        WHERE m.actor_id IS NULL LIMIT 1
    """).fetchone() is None, "账号库缺少操作人映射")
    # 复合主键保证同一操作人的版号唯一。仅核验现有版号范围，无法推断遗失的末版。
    require(db.execute("""
        SELECT 1 FROM identity_actors AS m
        LEFT JOIN identity_versions AS v ON v.actor_id = m.actor_id
        GROUP BY m.actor_id
        HAVING COUNT(v.version) = 0 OR MIN(v.version) <> 1 OR MAX(v.version) <> COUNT(v.version)
        LIMIT 1
    """).fetchone() is None, "账号库版本历史缺失或不连续")


def check_account_snapshot(path):
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
            db.execute("PRAGMA query_only=ON")
            require(db.execute("PRAGMA integrity_check").fetchmany(2) == [("ok",)], "账号库完整性检查未通过")
            db.row_factory = sqlite3.Row
            check_account_tables(db)
            require(db.execute("PRAGMA foreign_key_check").fetchone() is None, "账号库外键检查未通过")
            check_account_history(db)
    except sqlite3.Error:
        raise Mismatch("账号库完整性或结构检查未通过") from None


def account_hash(path):
    check_account_snapshot(path)
    return file_hash(path).hex()


def pair_hashes(business_path, account_path):
    with snapshot(business_path) as (_, mode, _):
        require(mode, "请提供账号模式的业务快照")
    return {"business": file_hash(business_path).hex(), "accounts": account_hash(account_path)}


@contextmanager
def checking(stage):
    try:
        yield
    except Mismatch as exc:
        raise Mismatch(f"{stage}核对失败。{exc}") from None
    except Exception:
        # 库、清单和文件系统的原始异常可能带有字段值或路径。
        raise Mismatch(f"{stage}核对失败，请检查文件及配套版本") from None


def preflight(business_path, account_path, baseline, expected):
    with checking("业务基准清单"):
        reference = load_manifest(baseline)
        require(reference.get("mode") == "account", "请提供账号模式的业务基准清单")
        require(type(reference["file"].get("bytes")) is int, "文件长度字段异常")
        require(reference["file"].get("sha256") == expected["business"], "两份清单的业务库字节摘要不一致")
    with checking("业务库"):
        # 两份清单已指向相同字节，只需做一次整库核验和文件摘要计算。
        verify_file(business_path, reference, exact=True)
    with checking("账号库"):
        require(account_hash(account_path) == expected["accounts"], "账号库字节摘要与配对清单不一致")


def pair_input(path, label):
    with checking(label):
        require(not path.is_symlink() and not path.name.endswith(SIDECARS),
                "请直接提供独立快照和清单，不能使用软链接或伴随文件")
        require(path.is_file(), "请核对输入文件是否齐全")
        return path.resolve(strict=True)


def account_access(path):
    """只读各账号末版。独立快照不能通过 AccountDirectory 打开，否则可能触发升级。"""
    from identity.lifecycle import _public

    records = {}
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        columns = {r["name"] for r in db.execute("PRAGMA table_info(identity_versions)")}
        menu = "hidden_pages" if "hidden_pages" in columns else "NULL AS hidden_pages"
        for row in db.execute(f"""
            SELECT actor_id, version, enabled, role, stations, {menu}
            FROM identity_versions JOIN (
                SELECT actor_id, MAX(version) AS version FROM identity_versions GROUP BY actor_id
            ) USING(actor_id, version)
        """):
            require(re.fullmatch("[0-9a-f]{32}", row["actor_id"]) and row["enabled"] in (0, 1),
                    "账号授权字段异常")
            record = _public(row)
            records[record["actorId"]] = record
    return records


def access_difference(current, restored):
    """比较方向为当前到拟恢复。菜单仅影响页面显示，不能算作站点授权。"""
    active = {key for key, row in current.items() if row["enabled"]}
    target = {key for key, row in restored.items() if row["enabled"]}
    both = active & target
    enabled = (target - active) & current.keys()
    new = target - current.keys()
    roles = sum(current[k]["role"] != restored[k]["role"] for k in both)
    menus = sum(current[k].get("hiddenPages", []) != restored[k].get("hiddenPages", []) for k in both)
    before = {(k, s) for k in active for s in current[k]["stations"]}
    after = {(k, s) for k in target for s in restored[k]["stations"]}
    return (f"当前至拟恢复，重新启用 {len(enabled)} 个，新增可用账号 {len(new)} 个，"
            f"不再可用 {len(active-target)} 个，换岗 {roles} 个。"
            f"账号与站点授权新增 {len(after-before)} 对，移除 {len(before-after)} 对。"
            f"菜单变化 {menus} 个。仅比较账号库末版，另核组织关联及业务访问权限。")


def linked_scope(db, accounts):
    """与演练管理页共用档案和部门命中规则。只在内存中保留对照键。"""
    import access_trial
    from modules import organization
    from modules.organization.preview import memberships

    data = organization.read_for_access(db)
    users = {u["id"]: u for u in data["users"]}
    departments = {d["id"] for d in data["departments"]}
    invalid = "档案或部门关联异常，请核对配套双库"
    require(len(users) == len(data["users"]), invalid)
    for actor, first, last, count, revision in db.execute("""
        SELECT actor, MIN(version), MAX(version), COUNT(*), MAX(organization_version)
        FROM trial_account_bindings GROUP BY actor
    """):
        require(actor in accounts and first == 1 and last == count and 1 <= revision <= data["version"], invalid)

    grants, links = set(), {}
    for actor, account in accounts.items():
        entry = access_trial._entry(db, data, account)
        rule = entry["binding"]
        uid, allowed = rule["profileId"], rule["departmentIds"]
        require(isinstance(allowed, list) and len(allowed) == len(set(allowed))
                and set(allowed) <= departments, invalid)
        if uid is None:
            require(not allowed, invalid)
        else:
            require(uid in users and type(users[uid]["enabled"]) is bool, invalid)
            require(set(memberships(users[uid])) <= departments, invalid)
        grants.update((actor, station) for station in entry["effectiveStations"])
        links[actor] = (uid, tuple(sorted(allowed)), entry["profileEnabled"], tuple(entry["sourceIds"]))
    return grants, links


def linked_difference(source, current, target, restored):
    with snapshot(source) as (before, mode, _), snapshot(target) as (after, _, _):
        require(mode and business.schema(before) == business.schema(after),
                "当前业务库须为配套结构的账号模式快照")
        active, old = linked_scope(before, current)
        effective, new = linked_scope(after, restored)
    changed = sum(old[k] != new[k] for k in old.keys() & new.keys())
    return (f"结合组织关联后，有效站点授权新增 {len(effective-active)} 对，移除 {len(active-effective)} 对。"
            f"两边共有的账号中，关联或命中来源变化 {changed} 个。请按岗位复核实际业务入口。")


def validate_point(commit, stamp):
    require(re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", commit) and int(commit, 16),
            "请指定完整的小写程序提交号")
    invalid_time = "请指定带时区、精确到秒的备份时点"
    require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
                         stamp, re.ASCII), invalid_time)
    try:
        datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError:
        raise Mismatch(invalid_time) from None


def pair(args):
    validate_point(args.commit, args.backup_time)
    paths = [pair_input(args.files[0], "业务库"), pair_input(args.files[1], "账号库")]
    manifest = pair_input(args.manifest, "配对清单") if args.manifest else None
    baseline = pair_input(args.business_manifest, "业务基准清单") if args.action == "preflight" else None
    compare = getattr(args, "compare_current", None)
    current_files = [pair_input(p, label) for p, label in zip(compare or (), ("当前账号库", "当前配对清单"))]
    extra = getattr(args, "current_business", None)
    current_business = pair_input(extra, "当前业务库") if extra else None
    inputs = [p for p in (*paths, manifest, baseline, *current_files, current_business) if p is not None]
    require(len({snapshot_state(p)[:2] for p in inputs}) == len(inputs), "双库及清单须各自独立")
    if not manifest:
        with publish(args.output, inputs) as work:
            write_manifest(work, dict(format=PAIR_FORMAT, commit=args.commit, backupTime=args.backup_time,
                                      **pair_hashes(*paths)))
        print("已生成独立双库配对清单")
        return
    with stable(inputs):
        with checking("配对清单"):
            expected = load_manifest(manifest, PAIR_FORMAT)
        require(expected["commit"] == args.commit, "程序提交与配对清单不一致")
        require(expected["backupTime"] == args.backup_time, "备份时点与配对清单不一致")
        if baseline:
            preflight(*paths, baseline, expected)
            success = "双库恢复预检通过。程序提交、备份时点、整库内容及双库字节均与预留清单一致"
            if current_files:
                with checking("授权变化"):
                    source, reference = current_files
                    trusted = load_manifest(reference, PAIR_FORMAT)
                    validate_point(trusted["commit"], trusted["backupTime"])
                    if args.current_point:
                        commit, stamp = args.current_point
                        validate_point(commit, stamp)
                        require(trusted["commit"] == commit, "当前程序提交与当前配对清单不一致")
                        require(trusted["backupTime"] == stamp, "当前备份时点与当前配对清单不一致")
                        success += "\n已核对当前配对清单的程序提交和备份时点。"
                    if args.expect_current_pair_sha256 is not None:
                        digest = args.expect_current_pair_sha256
                        require(re.fullmatch(r"[0-9a-f]{64}", digest), "请提供 64 位小写十六进制文件摘要")
                        require(file_hash(reference).hex() == digest, "当前配对清单文件摘要不一致")
                        success += "\n已核对当前配对清单文件摘要。"
                    require(account_hash(source) == trusted["accounts"], "当前账号库与预留配对清单不一致")
                    active, restored = account_access(source), account_access(paths[1])
                    success += "\n" + access_difference(active, restored)
                    if current_business:
                        require(file_hash(current_business).hex() == trusted["business"], "当前业务库与预留配对清单不一致")
                        success += "\n" + linked_difference(current_business, active, paths[0], restored)
        else:
            current = pair_hashes(*paths)
            changed = [name for key, name in (("business", "业务库"), ("accounts", "账号库"))
                       if current[key] != expected[key]]
            require(not changed, "、".join(changed) + "字节摘要与配对清单不一致")
            success = "程序提交、备份时点、业务库及账号库字节摘要均与配对清单一致"
    print(success)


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
    if action in PAIR_COMMANDS:
        return pair(args)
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
            write_manifest(work, inventory(paths[0]))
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


class SingleValue(argparse.Action):
    """同一选项重复时，避免最后一组值静默取代先前的恢复依据。"""

    def __call__(self, parser, namespace, values, option_string=None):
        if getattr(namespace, self.dest, None) is not None:
            parser.error(f"{option_string} 只能指定一次")
        setattr(namespace, self.dest, values)


class PreflightParser(argparse.ArgumentParser):
    def error(self, message):
        # argparse 的默认错误会回显多余参数，可能包含恢复件路径。
        super().error("请核对恢复预检参数，参见 preflight --help")


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    parser_type = PreflightParser if argv and argv[0] == "preflight" else argparse.ArgumentParser
    parser = parser_type(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    for name, help_text, count in (
        ("manifest", "生成外置内容清单", 1),
        ("verify", "按外置清单核对一份或多份业务副本", "+"),
        ("pair-manifest", "为账号模式业务库和独立账号快照生成配对清单", 2),
        ("pair-verify", "核对两库与预留配对清单", 2),
        ("preflight", "按两份预留清单只读预检账号模式的整套恢复件", 2),
        ("full", "从单文件业务快照生成全量基线", 1),
        ("delta", "按前后两份快照生成增量", 2),
        ("restore", "按全量基线和有序增量重建新副本", "+"),
    ):
        command = commands.add_parser(name, help=help_text)
        command.add_argument("files", nargs=count, type=Path, metavar="文件",
                             help="依次指定业务快照、账号快照" if name in PAIR_COMMANDS else None)
        command.set_defaults(manifest=None)
        if name in PAIR_COMMANDS:
            command.add_argument("--commit", action=SingleValue, required=True, help="快照对应的完整程序提交号")
            command.add_argument("--backup-time", action=SingleValue, required=True, help="保管方确认的备份时点，如 2026-11-01T08:00:00+08:00")
        if name in ("verify", "restore", "pair-verify"):
            command.add_argument("-m", "--manifest", action=SingleValue, required=True, type=Path, help="对应目标时点的外置清单")
        if name == "verify":
            command.add_argument("--exact", action="store_true", help="同时要求文件逐字节一致")
        elif name == "preflight":
            command.add_argument("--business-manifest", action=SingleValue, required=True, type=Path, help="预留的业务基准清单")
            command.add_argument("--compare-current", action=SingleValue, nargs=2, type=Path, metavar=("当前账号快照", "当前配对清单"),
                                 help="另列从当前账号库回到拟恢复时点的授权变化数量")
            command.add_argument("--current-business", action=SingleValue, type=Path, metavar="当前业务快照",
                                 help="与 --compare-current 同用，另核组织档案和部门限制后的有效站点")
            command.add_argument("--current-point", action=SingleValue, nargs=2, metavar=("当前提交号", "当前备份时点"),
                                 help="与 --compare-current 同用，按独立保管记录核对当前配对清单")
            command.add_argument("--expect-current-pair-sha256", action=SingleValue, metavar="文件摘要",
                                 help="与 --compare-current 同用，核对独立留存的当前配对清单文件 SHA-256")
            command.add_argument("--pair-manifest", action=SingleValue, dest="manifest", required=True, type=Path, help="预留的双库配对清单")
        elif name != "pair-verify":
            command.add_argument("-o", "--output", action=SingleValue, required=True, type=Path, help="尚不存在的输出文件")
    args = parser.parse_args(argv)
    if args.action == "preflight" and not args.compare_current:
        if args.current_business or args.current_point or args.expect_current_pair_sha256 is not None:
            parser.error("当前对照依据须与 --compare-current 同用")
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
