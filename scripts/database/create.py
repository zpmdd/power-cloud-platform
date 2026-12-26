"""按环境配置显式新建空 MySQL 数据库，拒绝覆盖已有库。"""
import argparse
import sys
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services/api"))
from database.config import connect, settings
from domain import Problem, check


def create(config):
    check(config.driver == "mysql", 400, "达梦请先由管理员分配独立空模式")
    with closing(connect(config, create=True)) as db, closing(db.cursor()) as cursor:
        try:
            # settings 已限制名称字符，DDL 的标识符不能按值绑定。
            cursor.execute(f"CREATE DATABASE `{config.name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin")
        except Exception:
            raise Problem(503, "建库失败，请核对建库权限、版本及库名是否已用") from None


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--identity", action="store_true", help="仅创建身份目录库")
    try:
        create(settings(accounts=parser.parse_args().identity))
    except Problem as exc:
        parser.error(str(exc))
    print("已建立独立空库")
