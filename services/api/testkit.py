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


def read_only(db):
    db.commit()
    db.begin(False, db.purpose)


@contextmanager
def transaction(db, *, write=True):
    db.begin(write, db.purpose)
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
