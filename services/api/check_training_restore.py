"""在两个已关闭的业务库副本间比对培训记录、原图和对应的站内操作。"""
import argparse
import hashlib
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

from domain import Problem
from server import ACCOUNT_DATA_ID
from modules.training import photos


class Mismatch(Exception):
    """仅返回检查项目，不在终端输出业务内容。"""


def require(ok, message):
    if not ok:
        raise Mismatch(message)


def summarize(rows):
    digest = hashlib.sha256()
    count = 0
    for row in rows:
        digest.update(json.dumps(list(row), separators=(",", ":")).encode("ascii") + b"\n")
        count += 1
    return count, digest.digest()


def checked_images(db):
    # 原图按编号逐一走与服务相同的内容校验，无须同时载入所有图片。
    rows = db.execute("""SELECT stationId,recordId,version,position,id,name,mime,size,sha256,uploadedAt
                         FROM training_photos ORDER BY stationId,recordId,version,position""")
    for row in rows:
        try:
            photos.download(db, row["stationId"], row["recordId"], row["id"])
        except Problem:
            raise Mismatch("有培训原图无法按编号读取或内容校验失败") from None
        yield row


def inspect(path):
    require(path.is_file(), "请指定已存在的业务库备份副本")
    # 只允许已独立备份的单文件快照，避免漏读仍在日志中的更改。
    require(not any(Path(str(path) + suffix).exists() for suffix in ("-wal", "-shm", "-journal")),
            "发现数据库伴随文件，请停止写入，用 SQLite 备份功能另存独立副本")
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.row_factory = sqlite3.Row
        kind = db.execute("PRAGMA application_id").fetchone()[0]
        names = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        require(kind in (0, ACCOUNT_DATA_ID) and "identity_accounts" not in names
                and {"training_records", "activity_records"} <= names, "需要配套的业务库，不能使用账号库")
        require([r[0] for r in db.execute("PRAGMA integrity_check")] == ["ok"], "数据库完整性检查未通过")
        records = summarize(db.execute("""SELECT stationId,id,version,updatedAt,date,project,title,
            owner,content,attendees,assessment FROM training_records ORDER BY stationId,id"""))
        changes = summarize(db.execute("""SELECT id,stationId,at,role,actorId,action,subjectId,version
            FROM activity_records WHERE resource='training' ORDER BY id"""))
        batches = {(r[0], r[1], r[2]): r[3] for r in db.execute("""SELECT stationId,subjectId,version,COUNT(*)
            FROM activity_records WHERE resource='training' AND action='追加培训图片'
            GROUP BY stationId,subjectId,version""")}
        images = summarize([])
        if "training_photos" in names:
            require(not db.execute("PRAGMA foreign_key_check(training_photos)").fetchone(), "培训图片所属记录缺失")
            for row in db.execute("""SELECT p.stationId,p.recordId,p.version,COUNT(*),MIN(p.position),MAX(p.position),
                     MIN(p.uploadedAt),MAX(p.uploadedAt),r.version
                     FROM training_photos p JOIN training_records r
                     ON r.stationId=p.stationId AND r.id=p.recordId
                     GROUP BY p.stationId,p.recordId,p.version"""):
                station, record, version, count, first, last, start, end, latest = row
                require(2 <= version <= latest and 1 <= count <= 3 and first == 1 and last == count and start == end,
                        "图片轮次、次序或时间不一致")
                require(batches.pop((station, record, version), 0) == 1, "图片轮次与站内操作不一致")
            images = summarize(checked_images(db))
        require(not batches, "存在追加操作但缺少对应的整轮图片")
        return kind, records, changes, images, "training_photos" in names


def compare(reference, restored):
    left, right = reference.resolve(strict=True), restored.resolve(strict=True)
    require(not left.samefile(right), "请分别提供基准备份与独立恢复件")
    before, after = inspect(left), inspect(right)
    require(before[0] == after[0], "两份业务库的身份模式不一致")
    require(after[4], "恢复件缺少培训图片表，请先在独立副本上完成升级")
    for i, label in enumerate(("培训记录", "培训操作", "培训原图与清单"), 1):
        require(before[i][0] == after[i][0], f"{label}数量不同，基准 {before[i][0]}，恢复件 {after[i][0]}")
        require(before[i] == after[i], f"{label}内容不一致")
    return before[1][0], before[2][0], before[3][0]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path, help="保留的同一时点业务库基准备份")
    parser.add_argument("restored", type=Path, help="独立恢复并停止服务后的业务库副本")
    args = parser.parse_args(argv)
    try:
        lessons, changes, count = compare(args.reference, args.restored)
    except Mismatch as exc:
        print(f"核对未通过。{exc}。", file=sys.stderr)
        return 1
    except (OSError, sqlite3.Error, ValueError, TypeError, RuntimeError):
        print("无法核对，请检查副本是否可读、版本是否匹配，且表与字段完好。", file=sys.stderr)
        return 1
    print(f"两份副本一致。培训记录 {lessons} 条，培训操作 {changes} 条，原图 {count} 张。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
