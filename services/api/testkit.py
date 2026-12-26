"""隔离 MySQL 测试夹具。只在本轮容器内随机建库，不读取服务端连接设置。"""
import os
import secrets
from contextlib import ExitStack, closing, contextmanager

from database import Database, session
from database.config import connect


def fresh(case=None):
    try:
        port = int(os.environ["POWER_TEST_MYSQL_PORT"])
        password = os.environ["POWER_TEST_MYSQL_PASSWORD"]
    except (KeyError, ValueError):
        raise RuntimeError("请用 python3 scripts/database/isolated.py 启动隔离测试") from None
    config = Database("mysql", "127.0.0.1", port, "pc_test_" + secrets.token_hex(12), "root", password)

    def execute(sql):
        with closing(connect(config, create=True)) as raw, closing(raw.cursor()) as cursor:
            cursor.execute(sql)

    execute(f"CREATE DATABASE `{config.name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin")
    if case is not None:
        case.addCleanup(execute, f"DROP DATABASE `{config.name}`")
    return config


def environment(business, accounts=None):
    env = {k: v for k, v in os.environ.items() if not k.startswith(("POWER_DB_", "POWER_ACCOUNT_", "POWER_TEST_"))}
    for prefix, config in (("POWER_DB_", business), ("POWER_ACCOUNT_", accounts)):
        if config is not None:
            for field in ("host", "port", "name", "user", "password"):
                env[prefix + field.upper()] = str(getattr(config, field))
    return env


def module_db(case, config=None):
    """测试局部建表时直接拿到真实服务连接，退出前回滚尚未提交的改动。"""
    config = config or fresh(case)
    stack = ExitStack()
    case.addCleanup(stack.close)
    db = stack.enter_context(session(config, "demo", prepare=True))
    stack.callback(db.rollback)
    return db


def attached(case, config, *, write=False):
    """接入已初始化的测试库，连接复用，事务由各个请求划分。"""
    stack = ExitStack()
    case.addCleanup(stack.close)
    db = stack.enter_context(session(config, "demo", write=write))
    stack.callback(db.rollback)
    db.commit()
    return db


def read_only(db):
    db.commit()
    db.begin(False, db.purpose)


@contextmanager
def transaction(db, *, write=None):
    # 多次模拟请求时，每次按需开始事务，保留外层只读限制。
    was_read_only = db._read_only
    if write is not None:
        db.begin(write, db.purpose)
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db._read_only = was_read_only


@contextmanager
def observe(config, purpose="demo"):
    """在 HTTP 请求之间观察最新提交。注入测试数据须开启独立写事务。"""
    with session(config, purpose, prepare=True) as db:
        db.commit()
        db.raw.autocommit(True)
        yield db


def orphans(db):
    violations = []
    groups = {}
    with closing(db.raw.cursor()) as cursor:
        cursor.execute("""SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME,
                                 COLUMN_NAME, REFERENCED_COLUMN_NAME
                          FROM information_schema.KEY_COLUMN_USAGE
                          WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL""")
        for child, key, parent, left, right in cursor:
            groups.setdefault((child, key, parent), []).append((left, right))
        for (child, key, parent), columns in groups.items():
            present = " AND ".join(f"c.`{left}` IS NOT NULL" for left, _ in columns)
            match = " AND ".join(f"c.`{left}`=p.`{right}`" for left, right in columns)
            cursor.execute(f"SELECT 1 FROM `{child}` c WHERE {present} AND NOT EXISTS "
                           f"(SELECT 1 FROM `{parent}` p WHERE {match}) LIMIT 1")
            if cursor.fetchone():
                violations.append((child, key))
    return violations


def clone(case, source):
    """在同一隔离实例中复制已提交的测试表、索引、数据与触发器。"""
    dest = fresh(case)
    if (source.host, source.port, source.user, source.password) != (
            dest.host, dest.port, dest.user, dest.password) or not source.name.startswith("pc_test_"):
        raise ValueError("只能复制本轮测试库")
    with closing(connect(dest)) as raw, closing(raw.cursor()) as cursor:
        cursor.execute("SET FOREIGN_KEY_CHECKS=0")
        cursor.execute(f"SHOW TABLES FROM `{source.name}`")
        for (table,) in cursor.fetchall():
            name = "`" + table.replace("`", "``") + "`"
            cursor.execute(f"SHOW CREATE TABLE `{source.name}`.{name}")
            cursor.execute(cursor.fetchone()[1])
            cursor.execute(f"INSERT INTO {name} SELECT * FROM `{source.name}`.{name}")
        cursor.execute(f"SHOW TRIGGERS FROM `{source.name}`")
        for trigger, event, table, body, timing, *_ in cursor.fetchall():
            cursor.execute(f"CREATE TRIGGER `{trigger}` {timing} {event} ON `{table}` FOR EACH ROW {body}")
        raw.commit()
    return dest


def contents(db):
    """对照每张表的已提交业务字段，包括附件原始字节。"""
    return {name: sorted(db.execute(f"SELECT * FROM {name}"), key=repr)
            for name in db.tables() - {"pc_storage"}}


@contextmanager
def trace(db):
    """只记 SQL 模板，不收集参数。"""
    from unittest.mock import patch
    commands = []
    run = db.run

    def track(result, sql, params):
        commands.append(sql)
        return run(result, sql, params)

    with patch.object(db, "run", track):
        yield commands


def reject_write(db, name, table, condition="TRUE", *, update=False):
    """让隔离库在指定写入点真实报错，验证事务和接口错误处理。"""
    db.commit()  # MySQL 的触发器 DDL 会提交，必须在待测业务开始之前安装。
    event = "UPDATE" if update else "INSERT"
    db._query(f"""CREATE TRIGGER `{name}` BEFORE {event} ON `{table}` FOR EACH ROW
                  BEGIN IF {condition} THEN
                    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='private-failure';
                  END IF; END""")


def allow_write(db, name):
    db.commit()
    db._query(f"DROP TRIGGER `{name}`")


def drop_table(db, name):
    """模拟尚未安装新表的原生测试库。DDL 会在 MySQL 中提交。"""
    db.commit()
    db._query(f"DROP TABLE {name}")
    db._objects_cache["TABLE"].discard(name)
    db._columns.pop(name, None)
