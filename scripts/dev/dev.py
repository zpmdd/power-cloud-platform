"""电力云平台本机开发服务。仅使用 Python 3.9+ 标准库。"""
import argparse
import fcntl
import http.client
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import time
from contextlib import ExitStack
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STATE = ROOT / "local" / "dev"
API_COMMAND = [sys.executable, "-B", "services/api/server.py"]
HOST = "127.0.0.1"
PORTS = {"api": 8100, "admin": 3100, "screen": 5173, "pad": 5180}
ACCOUNT_PAD_PORT = 3101
ACCOUNT_SCREEN_PORT = 3102
DEFAULT = ("api", "admin", "screen")
START_TIMEOUT = 60
STOP_TIMEOUT = 5


def options():
    parser = argparse.ArgumentParser(description="电力云平台本机开发服务（虚构演示数据）")
    parser.add_argument("action", choices=("start", "check", "stop"), nargs="?", default="start",
                        help="前台启动（默认）、只检查或请求停止")
    parser.add_argument("modules", metavar="模块", nargs="*",
                        help="按需指定 api admin screen pad，演示默认前三项，账号默认前两项，stop 默认全部")
    parser.add_argument("--with-pad", action="store_true", help="同时选择 PAD（演示 5180，账号 3101）")
    parser.add_argument("--account-mode", action="store_true",
                        help="使用独立身份库，可显式选择 screen（3102）和 pad（3101）")
    parser.add_argument("--api-port", type=int, default=PORTS["api"], help="指定 API 端口")
    args = parser.parse_intermixed_args()
    default = ("api", "admin") if args.account_mode else DEFAULT
    names = args.modules or list(PORTS if args.action == "stop" else default)
    if args.with_pad:
        names.append("pad")
    unknown = set(names) - PORTS.keys()
    if unknown:
        parser.error("未知模块 " + ", ".join(sorted(unknown)))
    if args.account_mode and args.action == "stop":
        parser.error("--account-mode 只用于启动或检查，停止时只需指定模块")
    if not 1 <= args.api_port <= 65535:
        parser.error("API 端口应在 1 到 65535 之间")
    if args.api_port != PORTS["api"] and (args.action == "stop" or ("screen" in names and not args.account_mode)):
        parser.error("--api-port 只用于启动或检查。演示大屏使用默认 API 端口")
    ports = dict(PORTS, api=args.api_port)
    if args.account_mode:
        ports["pad"] = ACCOUNT_PAD_PORT
        ports["screen"] = ACCOUNT_SCREEN_PORT
    args.ports = {name: port for name, port in ports.items() if name in names}
    # 前端单独启动时也不能把 API 指向自己的监听端口。
    for name, port in args.ports.items():
        if name != "api" and port == args.api_port:
            parser.error(f"{name} 和 API 不能使用相同端口 {port}")
    return args


def check_dependencies(names):
    parent = next(path for path in (STATE, STATE.parent, ROOT) if path.exists())
    if not parent.is_dir() or not os.access(parent, os.W_OK | os.X_OK):
        raise RuntimeError("无法写入 local/dev 运行目录")
    if "api" in names:
        if os.getenv("POWER_DB_DRIVER", "mysql").lower() not in ("mysql", "dm"):
            raise RuntimeError("POWER_DB_DRIVER 只支持 mysql、dm")
        # 只检查导入链，不提供数据库配置或建立连接。
        subprocess.run(API_COMMAND + ["--help"], cwd=ROOT, env=frontend_env(), stdout=subprocess.DEVNULL,
                       check=True, timeout=10)
    frontends = [name for name in names if name != "api"]
    if not frontends:
        return
    required = {"admin": (22, 13), "pad": (22, 12), "screen": (22, 0)}
    minimum = max(required[name] for name in frontends)
    if not shutil.which("node"):
        raise RuntimeError("请先安装 Node.js")
    version = subprocess.check_output(["node", "--version"], env=frontend_env(), text=True, timeout=5).strip()
    match = re.match(r"^v(\d+)\.(\d+)\.", version)
    if not match or tuple(map(int, match.groups())) < minimum:
        raise RuntimeError(f"当前 Node.js {version}，所选前端需要 >= {minimum[0]}.{minimum[1]}")
    for name in frontends:
        app = ROOT / "apps" / name
        package = json.loads((app / "package.json").read_text(encoding="utf-8"))
        deps = set(package.get("dependencies", {})) | set(package.get("devDependencies", {}))
        missing = [dep for dep in sorted(deps)
                   if not (app / "node_modules" / dep / "package.json").is_file()]
        cli = "next" if name == "admin" else "vite"
        if not (app / "node_modules" / ".bin" / cli).is_file():
            missing.append(f".bin/{cli}")
        if missing:
            raise RuntimeError(f"{name} 缺少 {', '.join(missing)}，请执行 npm --prefix apps/{name} ci")


def check_ports(ports):
    conflicts = []
    for name, port in ports.items():
        try:
            with socket.socket() as probe:
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                probe.bind((HOST, port))
        except OSError as exc:
            conflicts.append(f"{name} {HOST}:{port} 不可用（{exc}）")
    if conflicts:
        raise RuntimeError("\n".join(conflicts) + "\n请留出所选端口或只选择尚未启动的模块。")


def try_lock(handle):
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except BlockingIOError:
        return False


def require_lock(handle, name):
    if not try_lock(handle):
        raise RuntimeError(f"{name} 已由本仓库的启动器管理")


def check_locks(names):
    # 不同模式共用模块锁，即使端口不同也不能同时启动。预检不创建或清空锁文件。
    for name in names:
        try:
            with (STATE / f"{name}.lock").open("rb") as handle:
                require_lock(handle, name)
        except FileNotFoundError:
            continue


def reserve(stack, name):
    # 启动器持锁至回收完成。锁内空文件表示运行，stop 写入请求，无需保存或信任 PID。
    handle = stack.enter_context((STATE / f"{name}.lock").open("ab", buffering=0))
    require_lock(handle, name)
    handle.truncate(0)
    return handle


def request_stop(names):
    with ExitStack() as stack:
        pending = {}
        for name in names:
            try:
                handle = stack.enter_context((STATE / f"{name}.lock").open("r+b", buffering=0))
            except FileNotFoundError:
                continue
            if try_lock(handle):
                handle.close()
                continue
            handle.write(b"stop\n")
            pending[name] = handle
        if not pending:
            print("所选模块中没有由本启动器管理的服务。")
            return
        deadline = time.monotonic() + STOP_TIMEOUT + 5
        while pending:
            for name, handle in list(pending.items()):
                if try_lock(handle):
                    handle.close()
                    print(f"{name} 已停止")
                    del pending[name]
            if pending and time.monotonic() >= deadline:
                raise RuntimeError("等待停止超时 " + ", ".join(pending))
            if pending:
                time.sleep(0.1)


def frontend_env():
    return {k: v for k, v in os.environ.items() if not k.startswith("POWER_")}


def launch(name, port, api_port, account_mode, *, with_pad=False, with_screen=False):
    cwd = ROOT
    env = frontend_env()
    if name == "api":
        prefixes = ("POWER_DB_", "POWER_ACCOUNT_") if account_mode else ("POWER_DB_",)
        env.update((k, v) for k, v in os.environ.items() if k.startswith(prefixes))
    for key in ("NEXT_PUBLIC_IDENTITY_MODE", "NEXT_PUBLIC_API_BASE", "NEXT_PUBLIC_ACCOUNT_PAD",
                "NEXT_PUBLIC_ACCOUNT_SCREEN", "VITE_IDENTITY_MODE", "VITE_API_BASE"):
        env.pop(key, None)
    if name == "api":
        cmd = API_COMMAND + ["--port", str(port)]
        if account_mode:
            cmd.append("--account-mode")
    else:
        cwd = ROOT / "apps" / name
        # 显式传入关闭值，避免前端再次从 .env 文件载入上一种模式。
        mode = "local" if account_mode else "demo"
        base = f"http://{HOST}:{api_port}/api"
        if name == "admin":
            env["NEXT_PUBLIC_API_BASE"] = base
            env["NEXT_PUBLIC_IDENTITY_MODE"] = mode
            env["NEXT_PUBLIC_ACCOUNT_PAD"] = "1" if account_mode and with_pad else "0"
            env["NEXT_PUBLIC_ACCOUNT_SCREEN"] = "1" if account_mode and with_screen else "0"
            cmd = ["node", "node_modules/.bin/next", "dev", "--hostname", HOST, "--port", str(port)]
        else:
            env["VITE_IDENTITY_MODE"] = mode
            # 演示大屏只走 Vite 的同源代理。
            env["VITE_API_BASE"] = "" if name == "screen" and not account_mode else base
            cmd = ["node", "node_modules/.bin/vite", "--host", HOST, "--port", str(port), "--strictPort"]
    return subprocess.Popen(cmd, cwd=cwd, env=env, start_new_session=True, stdin=subprocess.PIPE)


def signal_group(child, sig):
    try:
        os.killpg(child.pid, sig)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        # macOS 回收最后一个进程时 killpg(pgid, 0) 会短暂返回 EPERM。
        # 探测时留到下一轮再查，真正发信号时仍报告权限错误。
        if sig == 0:
            return True
        raise


def terminate(children):
    # 组长先退出时仍可能留有 Next.js 工作进程。
    alive = [child for child in children if signal_group(child, signal.SIGTERM)]
    deadline = time.monotonic() + STOP_TIMEOUT
    while alive and time.monotonic() < deadline:
        for child in alive:
            child.poll()
        alive = [child for child in alive if signal_group(child, 0)]
        if alive:
            time.sleep(0.05)
    for child in alive:
        signal_group(child, signal.SIGKILL)
    for child in children:
        child.stdin.close()
        child.wait(timeout=2)


def ready(path, port, account_mode=False):
    conn = http.client.HTTPConnection(HOST, port, timeout=0.5)
    try:
        conn.request("GET", path)
        response = conn.getresponse()
        if path == "/api/stations":
            if account_mode:
                # 未登录的账号服务应返回 401。就绪探测不需要创建账号或登录。
                if response.status != 401:
                    return False
                error = json.load(response)
                return isinstance(error, dict) and isinstance(error.get("error"), str)
            return response.status == 200 and isinstance(json.load(response), list)
        return 200 <= response.status < 400
    except (OSError, http.client.HTTPException, ValueError):
        return False
    finally:
        conn.close()


def supervise(args):
    stopping = False

    def on_signal(signum, frame):
        nonlocal stopping
        stopping = True

    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, on_signal)

    STATE.mkdir(parents=True, exist_ok=True)
    with ExitStack() as stack:
        locks = {name: reserve(stack, name) for name in args.ports}
        children = {}
        stack.callback(terminate, children.values())
        for name, port in args.ports.items():
            if stopping:
                return
            children[name] = launch(name, port, args.api_port, args.account_mode,
                                    with_pad="pad" in args.ports, with_screen="screen" in args.ports)
        deadline = time.monotonic() + START_TIMEOUT
        waiting = set(children)
        while children and not stopping:
            requested = [name for name in children if os.fstat(locks[name].fileno()).st_size]
            if requested:
                terminate([children[name] for name in requested])
                for name in requested:
                    del children[name]
                    waiting.discard(name)
                    locks[name].close()
            for name, child in children.items():
                if child.poll() is not None:
                    raise RuntimeError(f"{name} 意外退出（{child.returncode}），正在清理本次启动的服务")
                path = "/api/stations" if name == "api" else "/"
                if name in waiting and ready(path, args.ports[name], args.account_mode):
                    waiting.remove(name)
                    print(f"{name} 就绪 http://{HOST}:{args.ports[name]}{path}", flush=True)
            if waiting and time.monotonic() >= deadline:
                raise RuntimeError("启动超时 " + ", ".join(sorted(waiting)))
            time.sleep(0.2)


def main():
    args = options()
    try:
        if sys.version_info < (3, 9):
            raise RuntimeError("需要 Python 3.9 或更高版本")
        if args.action == "stop":
            request_stop(args.ports)
        else:
            check_dependencies(args.ports)
            check_ports(args.ports)
            check_locks(args.ports)
            mode = "本机账号" if args.account_mode else "演示角色"
            print(f"{mode}模式检查通过 " + " ".join(f"{key}={port}" for key, port in args.ports.items()), flush=True)
            if args.action == "start":
                if "api" in args.ports:
                    print("虚构演示数据，使用 " + os.getenv("POWER_DB_DRIVER", "mysql").lower())
                print("按 Ctrl+C 停止本次启动的服务。", flush=True)
                supervise(args)
    except KeyboardInterrupt:
        return 130
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as exc:
        print(f"电力云平台 · {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
