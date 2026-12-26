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


def local_docker_env():
    env = {k: v for k, v in os.environ.items()
           if k in ("PATH", "HOME", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "DOCKER_CONFIG", "DOCKER_CONTEXT", "DOCKER_HOST")}
    host = env.get("DOCKER_HOST") if not env.get("DOCKER_CONTEXT") else None
    host = host or docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}", env=env)
    if not host.startswith("unix:///"):
        raise RuntimeError("一次性 MySQL 只允许本机 Docker 套接字")
    # 启动、查端口和回收使用同一端点，不跟随当前上下文切换。
    env.pop("DOCKER_CONTEXT", None)
    env["DOCKER_HOST"] = host
    return env


@contextmanager
def mysql():
    import pymysql

    env = local_docker_env()
    password = secrets.token_hex(32)
    container = docker("run", "--rm", "--pull=never", "-d", "-e", "MYSQL_ROOT_PASSWORD",
                       "--tmpfs", "/var/lib/mysql:rw", "-p", "127.0.0.1::3306", "mysql:8.0.36",
                       env=dict(env, MYSQL_ROOT_PASSWORD=password))
    try:
        port = docker("port", container, "3306/tcp", env=env).split(":")[-1]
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
        docker("rm", "-f", container, env=env)


def interrupted(signum, frame):
    raise KeyboardInterrupt


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("用法：python3 scripts/database/isolated.py 命令 [参数…]")
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGHUP, interrupted)
    env = {k: v for k, v in os.environ.items() if not k.startswith("POWER_")}
    try:
        with mysql() as variables:
            sys.exit(subprocess.call(sys.argv[1:], env=dict(env, **variables)))
    except KeyboardInterrupt:
        sys.exit(130)
