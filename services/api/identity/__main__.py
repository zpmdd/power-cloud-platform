"""在本机终端交互创建虚构账号。"""
import argparse
import getpass
import sys
import warnings
from pathlib import Path

from database import settings
from domain import Problem, SCOPES, check
from . import create_account


def main():
    parser = argparse.ArgumentParser(prog="python3 -m identity", description=__doc__,
                                     allow_abbrev=False)
    parser.add_argument("--db", type=Path, help="显式使用独立 SQLite 账号库文件")
    parser.add_argument("--role", choices=sorted(SCOPES), required=True, help="固定角色")
    parser.add_argument("--stations", nargs="+", required=True, help="授权站点 ID，以空格分隔")
    args = parser.parse_args()
    try:
        check(sys.stdin.isatty(), 400, "请在本机交互终端创建账号")
        username = input("虚构用户名（请勿使用真实账号）> ")
        with warnings.catch_warnings():
            # 无法关闭回显时终止，禁止回退到明文输入。
            warnings.simplefilter("error", getpass.GetPassWarning)
            password = getpass.getpass("虚构口令 > ")
            confirm = getpass.getpass("再次输入口令 > ")
        check(password == confirm, 400, "两次口令不一致")
        create_account(args.db or settings(accounts=True), username, password, args.role, args.stations)
    except Problem as exc:
        parser.exit(1, str(exc) + "\n")
    except (EOFError, KeyboardInterrupt, OSError, getpass.GetPassWarning):
        parser.exit(1, "交互输入失败，已停止创建账号\n")
    print("已创建本机虚构账号。")


if __name__ == "__main__":
    main()
