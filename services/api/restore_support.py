"""只读访问停止写入的独立业务库。"""
import os
import re
from contextlib import closing, contextmanager

from database import Connection, Database, Error, connect, session, settings
from domain import Problem


class Mismatch(Exception):
    """仅返回检查项目，不在终端输出业务内容。"""


def require(ok, message):
    if not ok:
        raise Mismatch(message)


def configured_pair():
    reference = settings()
    name, user, password = (os.getenv("POWER_RESTORE_" + key, "") for key in ("NAME", "USER", "PASSWORD"))
    host = os.getenv("POWER_RESTORE_HOST", reference.host)
    port = os.getenv("POWER_RESTORE_PORT", str(reference.port))
    require(re.fullmatch("[A-Za-z][A-Za-z0-9_]{0,62}", name) and user.strip() and password,
            "请独立设置 POWER_RESTORE_NAME、POWER_RESTORE_USER 和 POWER_RESTORE_PASSWORD")
    require(host.strip() and re.fullmatch("[0-9]{1,5}", port) and 0 < int(port) <= 65535,
            "恢复目标主机或端口无效")
    require(os.getenv("POWER_RESTORE_DRIVER", reference.driver).lower() == reference.driver,
            "恢复目标与基准的数据库驱动不同")
    if reference.driver == "dm":
        name = name.upper()
    return reference, Database(reference.driver, host, int(port), name, user, password)


def _instance(config):
    # 同名库可能经不同主机别名指向同一实例。无法确认独立性时拒绝。
    with closing(connect(config)) as raw, closing(raw.cursor()) as cursor:
        try:
            cursor.execute("SELECT @@server_uuid" if config.driver == "mysql" else "SELECT DB_MAGIC FROM V$DATABASE")
            row = cursor.fetchone()
        except Exception:
            raise Mismatch("无法确认同名库属于两个独立实例") from None
        require(row and row[0], "无法确认同名库属于两个独立实例")
        return row[0]


def independent(reference, restored):
    require(isinstance(reference, Database) and isinstance(restored, Database)
            and reference.driver == restored.driver, "请提供同一驱动的两份数据库配置")
    require(reference.location != restored.location and
            (reference.name.casefold() != restored.name.casefold() or _instance(reference) != _instance(restored)),
            "请分别提供基准备份与独立恢复件")
    return reference, restored


@contextmanager
def snapshot(config):
    """只读取用途标记；实际核对事务启动时由连接层再次校验同一用途。"""
    require(isinstance(config, Database), "请提供业务数据库配置")
    try:
        with closing(connect(config)) as raw:
            probe = Connection(raw, config)
            require("pc_storage" in probe.tables(), "无法核对，缺少数据库用途标记")
            marker = probe.execute("SELECT purpose FROM pc_storage WHERE id=1").fetchone()
            require(marker and marker[0] in ("demo", "business"), "需要配套的业务库，不能使用账号库")
        with session(config, marker[0]) as db:
            names = db.tables() - {"pc_storage"}
            require(not any(t.casefold().startswith("identity_") for t in names)
                    and {"training_records", "activity_records"} <= names, "需要配套的业务库，不能使用账号库")
            require(list(db.execute("SELECT id,purpose FROM pc_storage")) == [(1, marker[0])],
                    "业务库用途标记异常")
            yield db, marker[0] == "business", names
    except (Problem, Error):
        raise Mismatch("无法核对，请检查数据库用途、读权限及结构") from None
