"""用一次性 MySQL 执行虚构样例或测试，绝不复用开发库配置。"""
import os
import secrets
import signal
import subprocess
import sys
import time
from contextlib import contextmanager


def docker(*args, env=None):
    return subprocess.check_output(["docker", *args], env=env, text=True).strip()


@contextmanager
def mysql():
    import pymysql

    password = secrets.token_hex(32)
    container = docker("run", "--rm", "--pull=never", "-d", "-e", "MYSQL_ROOT_PASSWORD",
                       "--tmpfs", "/var/lib/mysql:rw", "-p", "127.0.0.1::3306", "mysql:8.0.36",
                       env=dict(os.environ, MYSQL_ROOT_PASSWORD=password))
    try:
        port = docker("port", container, "3306/tcp").split(":")[-1]
        for _ in range(120):
            try:
                with pymysql.connect(host="127.0.0.1", port=int(port), user="root",
                                     password=password, connect_timeout=2, read_timeout=2):
                    break
            except pymysql.Error:
                time.sleep(.5)
        else:
            raise RuntimeError("临时 MySQL 未就绪")
        yield {"POWER_TEST_MYSQL_PORT": port, "POWER_TEST_MYSQL_PASSWORD": password}
    finally:
        docker("rm", "-f", container)


def interrupted(signum, frame):
    raise KeyboardInterrupt


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("用法：python3 scripts/database/isolated.py 命令 [参数…]")
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGHUP, interrupted)
    env = {k: v for k, v in os.environ.items() if not k.startswith(("POWER_DB_", "POWER_ACCOUNT_", "POWER_TEST_"))}
    try:
        with mysql() as variables:
            sys.exit(subprocess.call(sys.argv[1:], env=dict(env, **variables)))
    except KeyboardInterrupt:
        sys.exit(130)
