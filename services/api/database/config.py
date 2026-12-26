"""独立业务库和账号库的连接配置。"""
import os
import re
from dataclasses import dataclass, field

from domain import Problem, check


@dataclass(frozen=True)
class Database:
    driver: str
    host: str
    port: int
    name: str
    user: str = field(repr=False)
    password: str = field(repr=False)

    def __post_init__(self):
        check(self.driver in ("mysql", "dm"), 400, "数据库驱动仅支持 mysql、dm")

    @property
    def location(self):
        return self.driver, self.host.casefold(), self.port, self.name.casefold()


def settings(accounts=False):
    prefix = "POWER_ACCOUNT_" if accounts else "POWER_DB_"
    driver = os.environ.get("POWER_DB_DRIVER", "mysql").lower()
    check(driver in ("mysql", "dm"), 400, "POWER_DB_DRIVER 只支持 mysql、dm")
    host = os.getenv(prefix + "HOST", os.getenv("POWER_DB_HOST", "127.0.0.1"))
    port = os.getenv(prefix + "PORT", os.getenv("POWER_DB_PORT", "3306" if driver == "mysql" else "5236"))
    check(host.strip() and re.fullmatch(r"[0-9]{1,5}", port) and 0 < int(port) <= 65535,
          400, prefix + "HOST 或 PORT 无效")
    name, user, password = (os.getenv(prefix + key, "") for key in ("NAME", "USER", "PASSWORD"))
    check(re.fullmatch("[A-Za-z][A-Za-z0-9_]{0,62}", name) and user.strip() and password,
          400, f"请配置 {prefix}NAME、{prefix}USER 和 {prefix}PASSWORD，库名须为字母开头的字母数字下划线")
    if driver == "dm":
        name = name.upper()
    return Database(driver, host, int(port), name, user, password)


def connect(config, *, create=False):
    check(isinstance(config, Database), 400, "请提供数据库配置")
    try:
        if config.driver == "mysql":
            import pymysql
            from pymysql.constants import CLIENT
            # 版本更新按匹配行数判定，与达梦的同值更新一致。
            return pymysql.connect(host=config.host, port=config.port, user=config.user,
                                   password=config.password, database=None if create else config.name,
                                   autocommit=False, connect_timeout=5, charset="utf8mb4",
                                   client_flag=CLIENT.FOUND_ROWS, binary_prefix=True,
                                   sql_mode="STRICT_ALL_TABLES,ONLY_FULL_GROUP_BY,NO_ENGINE_SUBSTITUTION")
        import dmPython
        return dmPython.connect(server=config.host, port=config.port, user=config.user,
                                password=config.password, schema=config.name, autoCommit=False)
    except ImportError:
        raise Problem(503, "缺少数据库驱动，请安装对应的 PyMySQL[rsa] 或 dmPython") from None
    except Exception:
        raise Problem(503, "数据库连接失败，请核对驱动、主机、库名和连接授权") from None
