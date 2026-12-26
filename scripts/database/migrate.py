"""只读核对独立 SQLite 副本，导入空 MySQL 数据库或达梦模式。"""
import argparse
import json
import sqlite3
import sys
from contextlib import closing, contextmanager
from graphlib import TopologicalSorter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services/api"))
from check_business_restore import check_records, schema
from database import dialect, session, settings
from domain import Problem
from identity._accounts import initialize_schema
from modules.assets import register
from restore_support import Mismatch, require, snapshot_state
from server import ACCOUNT_DATA_ID, initialize_business


@contextmanager
def source_copy(path, mode):
    path = path.resolve(strict=True)
    before = snapshot_state(path)
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as source:
        source.row_factory = sqlite3.Row
        kind = source.execute("PRAGMA application_id").fetchone()[0]
        require(kind == (ACCOUNT_DATA_ID if mode == "business" else 0), "来源业务模式不符")
        require([r[0] for r in source.execute("PRAGMA integrity_check")] == ["ok"], "副本损坏")
        require(not source.execute("PRAGMA foreign_key_check").fetchone(), "副本外键不完整")
        yield source, before


def _tables(template, source):
    objects = schema(template)
    # 表名、列名与建表 SQL 只来自当前程序的空模板，不执行来源库内的 SQL。
    tables = {name: sql for kind, name, _, sql in objects if kind == "table" and name != "sqlite_sequence"}
    require({r[:3] for r in objects} == {r[:3] for r in schema(source)}, "副本结构不匹配，请先在副本升级")
    dependencies = TopologicalSorter()
    for name in tables:
        info = f"PRAGMA table_info({name})"
        require([tuple(r) for r in template.execute(info)] == [tuple(r) for r in source.execute(info)],
                "副本字段或主键不匹配，请先在副本升级")
        parents = {r[2] for r in template.execute(f"PRAGMA foreign_key_list({name})")} - {name}
        dependencies.add(name, *sorted(parents))
    return {name: tables[name] for name in dependencies.static_order()}


def _copy_table(source, db, name):
    info = source.execute(f"PRAGMA table_info({name})").fetchall()
    columns = [r["name"] for r in info]
    keys = [r["name"] for r in info if r["pk"]]
    require(keys and set(db.columns(name)) == set(columns), "目标列不匹配")
    fields = ",".join(columns)
    insert = f"INSERT INTO {name}({fields}) VALUES({','.join('?' for _ in columns)})"
    where = " AND ".join(key + "=?" for key in keys)
    # 保留逻辑插入次序。显式迁移活动编号，不能用新序号替代历史分页依据。
    order = " ORDER BY rowid" if name in dialect.ORDERED or name == "exchange_messages" else ""
    explicit = not db.mysql and name == "activity_records"
    if explicit:
        db._query('SET IDENTITY_INSERT "activity_records" ON')
    count = 0
    for row in source.execute(f"SELECT {fields} FROM {name}" + order):
        values = tuple(row)
        if name == "assets_register":
            code = json.loads(row["data"])["assetCode"]
            require(register.storage_key(source, code) == row["code_key"], "资产编号与原去重键不符")
            values = tuple(register.storage_key(db, code) if col == "code_key" else row[col] for col in columns)
        db.execute(insert, values)
        saved = db.execute(f"SELECT {fields} FROM {name} WHERE {where}", tuple(row[key] for key in keys)).fetchone()
        require(saved == values and all(type(a) is type(b) for a, b in zip(saved, values)),
                f"{name} 记录内容或类型不一致")
        count += 1
    if explicit:
        db._query('SET IDENTITY_INSERT "activity_records" OFF')
    require(db.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0] == count, f"{name} 行数不一致")
    return count


def migrate(path, mode):
    require(mode in ("demo", "business", "identity"), "来源业务模式无效")
    path = path.resolve(strict=True)
    identity = mode == "identity"
    config = settings(accounts=identity)
    with closing(sqlite3.connect(":memory:")) as template, source_copy(path, mode) as (source, before):
        template.row_factory = sqlite3.Row
        (initialize_schema if identity else initialize_business)(template)
        tables = _tables(template, source)
        if not identity:
            check_records(source, mode == "business")
            last = source.execute("SELECT seq FROM sqlite_sequence WHERE name='activity_records'").fetchone()
            require(not last or last[0] == source.execute("SELECT MAX(id) FROM activity_records").fetchone()[0],
                    "活动自增位置与现存末条不一致，不能安全迁移")
        # DDL 可能隐式提交。只有全表逐字段回读一致才在数据事务中切换用途标记。
        with session(config, "loading", prepare=True, fresh=True) as db:
            for statement in tables.values():
                db.execute(statement)
            for kind, _, _, statement in schema(template):
                if kind in ("index", "trigger") and statement:
                    db.execute(statement)
            db.begin(True, "loading")
            count = sum(_copy_table(source, db, name) for name in tables)
            require(snapshot_state(path) == before, "导入期间副本发生变化")
            db.execute("UPDATE pc_storage SET purpose=? WHERE id=1", (mode,))
    return len(tables), count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("demo", "business", "identity"))
    parser.add_argument("copy", type=Path, help="已停止写入的独立 SQLite 备份副本")
    args = parser.parse_args()
    try:
        tables, count = migrate(args.copy, args.mode)
    except (Problem, Mismatch) as exc:
        parser.error(str(exc))
    except Exception:
        parser.error("迁移未确认完成，请保留来源副本，核对目标库后使用新空库重试")
    print(f"已逐行核对 {tables} 张表，共 {count} 条记录。请在独立环境重新启动并验收。")
