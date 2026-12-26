"""用本地 Git 提交离线预检电力云平台，临时试启虚构演示并自动停止。"""
import argparse
import http.client
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from contextlib import ExitStack, closing, contextmanager, suppress
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent / name) for name in ("verify", "dev", "database")]
import dev
import verify
from isolated import mysql


API = """
import sys
from server import create_server
from testkit import fresh
with create_server(fresh()) as service:
    with open(sys.argv[1], "x") as ready:
        ready.write(str(service.server_port))
    service.serve_forever()
"""
NEED_NODE = "请在当前终端启用 Node.js 22.12 或以上版本及配套 npm，或用 --api-only 仅试 API"
NEED_CACHE = "请用 npm_config_cache 指向仓库外同平台、同锁文件的完整缓存，并核对可用空间"
NEED_MYSQL = "请核对配套原生版本、独立 Python 环境的 PyMySQL[rsa]、本机 Docker 和已缓存的 mysql:8.0.36"
CHECK_BOOT = "请检查临时 MySQL、该版本入口、回环监听权限、临时空间和可用内存"
CHECK_TEMP = "请将临时目录设在仓库外，确认可创建、执行和清理临时文件"
STOP_SIGNALS = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
VITE_ENTRIES = {"screen": "src/main.js", "pad": "src/main.tsx"}


def announce(*values, file=None, flush=True):
    """进度由调用方选读。管道断开后，仍要执行核验、清理并按实际结果退出。"""
    stream = sys.stdout if file is None else file
    try:
        print(*values, file=stream, flush=flush)
    except BrokenPipeError:
        # 仅替换本进程中已断开的输出，避免解释器退出时再次刷新而把状态码改为 120。
        with open(os.devnull, "wb") as sink:
            os.dup2(sink.fileno(), stream.fileno())


def require(condition):
    if not condition:
        raise RuntimeError()


@contextmanager
def step(result, name, hint):
    # 输出管道被提前关闭也要能进入清理步骤。
    with suppress(OSError):
        announce("→", name)
    start = time.monotonic()
    item = dict(name=name, status="failed")
    result["checks"].append(item)
    try:
        yield
        item["status"] = "passed"
    except KeyboardInterrupt:
        item["status"] = "interrupted"
        raise
    except Exception:
        item["hint"] = hint
        raise
    finally:
        item["ms"] = round((time.monotonic() - start) * 1000)


@contextmanager
def cleaning():
    # 清理过程中收到的中断等到子进程或目录回收后再交给主流程。
    previous = signal.pthread_sigmask(signal.SIG_BLOCK, STOP_SIGNALS)
    try:
        yield
    finally:
        signal.pthread_sigmask(signal.SIG_SETMASK, previous)


def run(command, cwd, env, timeout=15, *, capture=False):
    child = subprocess.Popen(command, cwd=cwd, env=env, start_new_session=True,
                             stdin=subprocess.PIPE, stderr=subprocess.DEVNULL,
                             stdout=subprocess.PIPE if capture else subprocess.DEVNULL)
    try:
        output, _ = child.communicate(timeout=timeout)
        require(child.returncode == 0)
        if capture:
            return output.decode("ascii").strip()
    finally:
        with cleaning():
            dev.terminate([child])
            if capture:
                child.stdout.close()


def dependencies(result, source, env, api_only):
    with step(result, "API 依赖", NEED_MYSQL):
        run([sys.executable, "-B", "-c", "import ssl, pymysql, cryptography; "
             "from database import Error, IntegrityError, OperationalError; from testkit import fresh"],
            source / "services/api", env)
        run([sys.executable, "-B", "services/api/server.py", "--help"], source, env)
        # Docker 需要接收方的本机上下文。只查本地镜像，不创建容器或拉取。
        docker_env = {k: v for k, v in os.environ.items()
                      if k in ("PATH", "HOME", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME") or k.startswith("DOCKER_")}
        run(["docker", "image", "inspect", "mysql:8.0.36"], source, docker_env)
    if api_only:
        return
    with step(result, "Node.js 和 npm", NEED_NODE):
        for tool in ("node", "npm"):
            version = run([tool, "--version"], source, env, capture=True)
            match = re.fullmatch(r"v?([0-9]{1,5})\.([0-9]{1,5})\.[0-9]{1,5}", version)
            require(match)
            result["versions"][tool] = version
            if tool == "node":
                require(tuple(map(int, match.groups())) >= (22, 12))
    with step(result, "npm 缓存", NEED_CACHE):
        # 缓存位置同 verify，空白机器上不让 npm 创建持久目录。
        cache = Path(os.getenv("npm_config_cache") or os.getenv("NPM_CONFIG_CACHE")
                     or Path.home() / ".npm").expanduser().resolve()
        require(cache.is_dir() and verify.ROOT not in (cache, *cache.parents))
        install = dict(env, npm_config_cache=str(cache), npm_config_logs_dir=env["TMPDIR"])
    for app in verify.APPS:
        with step(result, app + " 离线依赖", NEED_CACHE):
            cwd = source / "apps" / app
            run(["npm", "ci", "--offline", "--no-audit", "--no-fund", "--ignore-scripts"],
                cwd, install, timeout=240)
            # 用目标版本的开发启动器核实直接依赖和本地 CLI，不启动默认端口。
            run([sys.executable, "-B", "-c",
                 "import dev, sys; dev.check_dependencies(sys.argv[1:])", app],
                source / "scripts/dev", env)
            run(["node", "--input-type=module", "-e",
                 "await import('next')" if app == "admin" else "await import('vite')"], cwd, env)


def launch(app, source, env, children, api_port=None):
    work = source.parent
    ready = work / (app + ".port")
    if app == "api":
        cwd = source / "services/api"
        command = [sys.executable, "-B", "-c", API, str(ready)]
    else:
        cwd = source / "apps" / app
        api = f"http://{dev.HOST}:{api_port}"
        env = dict(env, NEXT_PUBLIC_IDENTITY_MODE="demo", NEXT_PUBLIC_ACCOUNT_PAD="0",
                   NEXT_PUBLIC_API_BASE=api + "/api", VITE_IDENTITY_MODE="demo",
                   VITE_API_BASE=api + "/api", NEXT_IGNORE_INCORRECT_LOCKFILE="1",
                   NEXT_DISABLE_SWC_WASM="1", npm_config_registry="http://127.0.0.1:0/")
        command = ["node", "--input-type=module", "-e", (HERE / "serve.mjs").read_text("utf-8"),
                   app, api, str(ready)]
    child = subprocess.Popen(command, cwd=cwd, env=env, start_new_session=True,
                             stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    children.append(child)
    deadline = time.monotonic() + dev.START_TIMEOUT
    while time.monotonic() < deadline:
        require(all(process.poll() is None for process in children))
        if ready.exists() and ready.stat().st_size:
            port = int(ready.read_text("ascii"))
            require(1024 <= port <= 65535)
            return port
        time.sleep(0.05)
    raise TimeoutError()


def get(port, path, mime="application/json", *, role="operator", status=200):
    with closing(http.client.HTTPConnection(dev.HOST, port, timeout=dev.START_TIMEOUT)) as conn:
        headers = {"X-Demo-Role": role} if path.startswith("/api/") else {}
        conn.request("GET", path, headers=headers)
        response = conn.getresponse()
        require(response.status == status)
        if status == 307:
            require(response.getheader("Location") == "/dashboard/energy")
            return
        require(response.headers.get_content_type() in mime.split())
        body = response.read()
        require(body.strip())
        return json.loads(body) if mime == "application/json" else body.decode("utf-8")


def probe_api(port):
    require([row["id"] for row in get(port, "/api/stations")] == ["S1"])
    report = get(port, "/api/stations/S1/energy?month=2026-11")
    require(report["stationId"] == "S1" and report["month"] == "2026-11"
            and len(report["days"]) == 30
            and sum(row["kwh"] for row in report["days"]) == report["actualKwh"] == 5459280)
    require(get(port, "/api/stations/S2/energy?month=2026-11", status=403)["error"])


def probe_app(app, port):
    if app == "admin":
        get(port, "/", status=307)
        page = get(port, "/dashboard/energy", "text/html")
        require("月度对账" in page and "电力云平台" in page)
        return
    entry = "/" + VITE_ENTRIES[app]
    page = get(port, "/", "text/html")
    require("电力云平台" in page and entry in page)
    get(port, entry, "text/javascript application/javascript")
    if app == "screen":
        stations = get(port, "/api/stations", role="manager")
        require(sorted(row["id"] for row in stations) == ["S1", "S2"])


def smoke(result, source, env, api_only):
    children = []
    database = ExitStack()
    try:
        with step(result, "API 站点、月报和跨站拒绝", CHECK_BOOT):
            # 将容器交给清理栈后再响应中断。只给 API 一份独立环境。
            with cleaning():
                variables = database.enter_context(mysql())
            api_port = launch("api", source, dict(env, **variables), children)
            probe_api(api_port)
        if not api_only:
            for app in verify.APPS:
                with step(result, app + " 页面和入口", CHECK_BOOT):
                    port = launch(app, source, env, children, api_port)
                    probe_app(app, port)
                    require(all(child.poll() is None for child in children))
    finally:
        # 先停止服务，即使进程回收出错也要释放本次 MySQL。
        with cleaning(), step(result, "停止本次服务", "请核对本次子进程和临时 MySQL 是否已退出"), database:
            dev.terminate(children)


def execute(args, result):
    with step(result, "运行环境", CHECK_TEMP):
        require(sys.version_info >= (3, 9))
        temp = Path(tempfile.gettempdir()).absolute()
        require(verify.ROOT not in (temp.resolve(), *temp.resolve().parents))
        folder = tempfile.TemporaryDirectory(prefix="pch-", dir=temp)
    try:
        with step(result, "Git 提交与归档", "请核对本地 Git、提交号及交付源码是否齐全"):
            require(args.commit == "HEAD" or re.fullmatch("[a-f0-9]{7,64}", args.commit))
            work = Path(folder.name)
            env = dict(verify.environment(work), npm_config_offline="true", npm_config_update_notifier="false")
            selection = argparse.Namespace(commit=args.commit, frontend_only=False, backend_only=args.api_only)
            source, sha = verify.snapshot(work, selection, env, announce)
            require(args.commit == "HEAD" or sha.startswith(args.commit))
            result["commit"] = sha
            for entry in ("services/api/server.py", "services/api/testkit.py", "scripts/database/isolated.py"):
                require((source / entry).is_file())
            if not args.api_only:
                require((source / "scripts/dev/dev.py").is_file())
                for app in verify.APPS:
                    cwd = source / "apps" / app
                    entries = (("src/app/dashboard/energy/page.tsx",) if app == "admin"
                               else ("index.html", VITE_ENTRIES[app]))
                    require(all((cwd / file).is_file() for file in ("package.json", "package-lock.json", *entries)))
        dependencies(result, source, env, args.api_only)
        if not args.check_only:
            smoke(result, source, env, args.api_only)
    finally:
        with cleaning(), step(result, "清理临时目录", CHECK_TEMP):
            folder.cleanup()


class HandoverParser(argparse.ArgumentParser):
    """帮助和参数错误出现在试启之前，也沿用相同的管道处理。"""

    def print_help(self, file=None):
        announce(self.format_help().rstrip("\n"), file=file)

    def error(self, message):
        announce(self.format_usage().rstrip("\n"), file=sys.stderr)
        # argparse 的错误消息可能含调用方输入的完整路径。
        announce("请核对提交号、选项及唯一的摘要路径，详见 --help", file=sys.stderr)
        self.exit(2)


def main():
    parser = HandoverParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("commit", help="本地提交号（至少七位），或 HEAD")
    parser.add_argument("--check-only", action="store_true", help="仅预检，不监听端口")
    parser.add_argument("--api-only", action="store_true", help="仅检查 API，无需 Node.js 或 npm")
    parser.add_argument("--json", action="append", type=Path, metavar="FILE", help="另存仓库外的新 JSON 文件，只能指定一次")
    args = parser.parse_args()
    if args.json:
        if len(args.json) != 1:
            parser.error("重复指定摘要路径")
        args.json = args.json[0]
    result = dict(commit=None, scope="api" if args.api_only else "all",
                  mode="check" if args.check_only else "smoke", versions=dict(python=sys.version.split()[0]),
                  checks=[], status="failed")
    for sig in STOP_SIGNALS:
        signal.signal(sig, verify.interrupted)
    if args.json:
        try:
            args.json = args.json.parent.resolve(strict=True) / args.json.name
            require(args.json.suffix == ".json" and verify.ROOT not in args.json.parents)
            require(args.json.parent.is_dir() and not os.path.lexists(args.json))
        except (OSError, RuntimeError):
            announce("请指定仓库外已有目录中的新 .json 文件", file=sys.stderr)
            return 1
    try:
        execute(args, result)
        result["status"] = "passed"
        code = 0
    except KeyboardInterrupt:
        result["status"] = "interrupted"
        code = 130
    except Exception:
        code = 1
    for item in result["checks"]:
        if "hint" in item:
            announce("失败 ·", item["name"], "·", item["hint"], file=sys.stderr)
    if args.json:
        try:
            # 完成写入后才发布，目标被抢先创建时也不能覆盖。
            with tempfile.TemporaryDirectory(dir=args.json.parent) as stage:
                path = Path(stage) / "result"
                path.touch(mode=0o600)
                path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", "utf-8")
                os.link(path, args.json)
        except OSError:
            announce("结果未能写入，请检查目录权限及文件名是否已占用", file=sys.stderr)
            return 1
    passed = sum(item["status"] == "passed" for item in result["checks"])
    scope = "仅 API" if args.api_only else "API 和三端"
    mode = "仅预检" if args.check_only else "预检和试启"
    announce(" · ".join(f"{name} {version}" for name, version in result["versions"].items()))
    announce(f"本机虚构演练 · {scope} · {mode} · {result['status']} · 已通过 {passed}/{len(result['checks'])} 项")
    return code


if __name__ == "__main__":
    sys.exit(main())
