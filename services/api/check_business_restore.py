"""只读比对同一时点、同一版本的两份独立业务库，包含原图和批次回执。"""
import argparse
import sqlite3
import sys
from contextlib import closing
from itertools import zip_longest
from pathlib import Path

from domain import Problem
from restore_support import Mismatch, independent, require, snapshot
from server import initialize_business
from changes import REGISTER_ATTACHMENT_ACTION
from modules.assets import register_attachments


def schema(db):
    # 忽略查询优化器统计信息及物理页号。保留自增位置、索引、触发器和建表定义。
    return [tuple(row) for row in db.execute("""
        SELECT type, name, tbl_name, sql FROM sqlite_master
        WHERE name NOT GLOB 'sqlite_stat[0-9]*' ORDER BY type, name
    """)]


def keyed_rows(db, name, keys):
    # 表名及列序号均取自当前程序生成的内存基准。使用主键顺序，不依赖文件中的物理行序。
    order = ", ".join(str(index + 1) for index in keys)
    previous = None
    for row in db.execute(f'SELECT * FROM "{name}" ORDER BY {order}'):
        key = tuple(row[index] for index in keys)
        require(None not in key and key != previous, f"{name} 存在空键或重复键")
        previous = key
        yield tuple(row)


def check_register_attachments(db):
    # 每次成功追加只写一条操作。即使两份副本都少最后一件，也能从记录发现遗漏。
    operations = db.execute("""
        SELECT stationId, subjectId, version, role FROM activity_records
        WHERE resource='asset' AND action=? ORDER BY stationId, subjectId, id
    """, (REGISTER_ATTACHMENT_ACTION,))
    try:
        for ref, event in zip_longest(register_attachments.verified_references(db), operations):
            require(event is not None and ref == tuple(event), "设备台账资料与追加记录不一致")
    except Problem:
        raise Mismatch("设备台账资料无法按登记版本、附件序号和文件号核验") from None


def compare(reference, restored):
    left, right = independent(reference, restored)
    with snapshot(left) as (before, source_mode, _), snapshot(right) as (after, target_mode, _), \
            closing(sqlite3.connect(":memory:")) as template:
        require(source_mode == target_mode, "两份业务库的身份模式不一致")
        template.row_factory = sqlite3.Row
        initialize_business(template)
        expected = schema(template)
        for label, db in (("基准", before), ("恢复件", after)):
            require(schema(db) == expected, f"{label}结构与当前程序不一致，请核对配套版本")
            require(not db.execute("PRAGMA foreign_key_check").fetchone(), f"{label}外键检查未通过")
        require(before.execute("PRAGMA user_version").fetchone()[0] ==
                after.execute("PRAGMA user_version").fetchone()[0], "业务库版本标记不同")
        tables = rows = 0
        for kind, name, _, _ in expected:
            if kind != "table":
                continue
            columns = template.execute(f'PRAGMA table_info("{name}")')
            keys = [col["cid"] for col in sorted(columns, key=lambda c: c["pk"]) if col["pk"]]
            if name == "sqlite_sequence":
                keys = [0]  # 自增表名
            require(keys, f"{name} 缺少可核对的主键")
            for a, b in zip_longest(keyed_rows(before, name, keys), keyed_rows(after, name, keys)):
                require(a is not None and b is not None, f"{name} 记录数量不同")
                require(a == b and all(type(x) is type(y) for x, y in zip(a, b)), f"{name} 记录内容不同")
                rows += 1
            tables += 1
        # 已逐字段核对两份副本相同，恢复件只需额外校验一次。
        check_register_attachments(after)
        return tables, rows


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path, help="同一时点的基准备份")
    parser.add_argument("restored", type=Path, help="停止写入的独立恢复件")
    args = parser.parse_args(argv)
    try:
        tables, rows = compare(args.reference, args.restored)
    except Mismatch as exc:
        print(f"核对未通过。{exc}。", file=sys.stderr)
        return 1
    except (OSError, sqlite3.Error, ValueError, TypeError, RuntimeError):
        print("无法核对，请检查文件是否为可读的完整业务库副本。", file=sys.stderr)
        return 1
    print(f"两份业务库结构和内容一致。共 {tables} 张表、{rows} 行，含自增序号。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
