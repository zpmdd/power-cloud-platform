"""在两个已关闭的业务库副本间比对培训记录、原图和对应的站内操作。"""
import argparse
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

from domain import Problem
from restore_support import Mismatch, independent, require, snapshot
from modules.training import photos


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
    with snapshot(path) as (db, kind, names):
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
    left, right = independent(reference, restored)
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
