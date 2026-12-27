"""在临时仓库中运行启动器与虚构 API、前端替身，不接触开发端口。"""
from contextlib import ExitStack
import http.client
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

if __package__:
    from . import dev
else:
    import dev


# 模拟 API 的参数、环境边界和就绪协议。测试不导入服务或连接数据库。
API = """
import argparse, os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

if "--help" in sys.argv and any(k.startswith(("POWER_DB_", "POWER_ACCOUNT_")) for k in os.environ):
    sys.exit(11)
parser = argparse.ArgumentParser(allow_abbrev=False)
parser.add_argument("--port", type=int, required=True)
parser.add_argument("--account-mode", action="store_true")
args = parser.parse_args()
if not os.getenv("POWER_DB_PASSWORD") or bool(os.getenv("POWER_ACCOUNT_PASSWORD")) != args.account_mode:
    sys.exit(12)
if os.getenv("TEST_EXIT") == "api":
    sys.exit(17)

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/api/stations":
            self.send_error(404)
            return
        self.send_response(401 if args.account_mode else 200)
        self.end_headers()
        self.wfile.write(b'{"error":"login"}' if args.account_mode else b'[{"id":"S1"}]')

HTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
"""


# 替身只模拟命令行和 HTTP 监听，也可模拟组长退出、工作进程仍监听。
NODE = """#!/usr/bin/env python3
import json, os, signal, subprocess, sys, time
from pathlib import Path
if any(k.startswith(("POWER_DB_", "POWER_ACCOUNT_")) for k in os.environ):
    sys.exit(13)
if sys.argv[1] == "--version":
    print(os.environ.get("TEST_NODE", "v22.13.0"))
    sys.exit(0)
# 模拟前端从 .env.local 为进程中未指定的选项补值。
if Path(".env.local").exists():
    for line in Path(".env.local").read_text().splitlines():
        key, value = line.split("=", 1)
        os.environ.setdefault(key, value)
keys = ("NEXT_PUBLIC_API_BASE", "NEXT_PUBLIC_IDENTITY_MODE", "NEXT_PUBLIC_ACCOUNT_PAD", "NEXT_PUBLIC_ACCOUNT_SCREEN",
        "VITE_API_BASE", "VITE_IDENTITY_MODE")
Path("launch.json").write_text(json.dumps([sys.argv[1:], {key: os.getenv(key) for key in keys}]))
if os.getenv("TEST_HANG") == Path.cwd().name:
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    time.sleep(30)
    sys.exit(1)
port = sys.argv[sys.argv.index("--port") + 1]
cmd = [sys.executable, "-B", "-m", "http.server", port, "--bind", "127.0.0.1"]
if os.getenv("TEST_EXIT") == Path.cwd().name:
    worker = subprocess.Popen(cmd)
    while not Path("exit").exists():
        time.sleep(0.05)
    sys.exit(17)
os.execv(sys.executable, cmd)
"""


class DevTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="虚构 演示 ")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        server = self.root / "services/api/server.py"
        server.parent.mkdir(parents=True)
        server.write_text(API, encoding="utf-8")
        self.state = self.root / "local/dev"
        self.bin = self.root / "bin"
        self.bin.mkdir()
        (self.bin / "python3").symlink_to(sys.executable)
        self.env = dict(dev.frontend_env(), PATH=str(self.bin), PYTHONDONTWRITEBYTECODE="1",
                        POWER_DB_PASSWORD=secrets.token_hex(), POWER_ACCOUNT_PASSWORD=secrets.token_hex())
        with ExitStack() as stack:
            def reserve_port():
                probe = stack.enter_context(socket.socket())
                probe.bind((dev.HOST, 0))
                return probe.getsockname()[1]

            self.ports = {name: reserve_port() for name in dev.PORTS}
            self.account_pad_port = reserve_port()
            self.account_screen_port = reserve_port()
            self.custom_api_port = reserve_port()
        # 启动器使用真实命令解析、依赖检查、监听探测与进程组回收。
        self.command = [sys.executable, "-B", "-c", f"""
import dev, sys
dev.ROOT = dev.Path({str(self.root)!r})
dev.STATE = dev.ROOT / 'local/dev'
dev.PORTS = {self.ports!r}
dev.ACCOUNT_PAD_PORT = {self.account_pad_port}
dev.ACCOUNT_SCREEN_PORT = {self.account_screen_port}
sys.exit(dev.main())
"""]
        self.cwd = Path(dev.__file__).parent
        self.log = self.root / "start.log"

    def frontends(self):
        node = self.bin / "node"
        node.write_text(NODE, encoding="utf-8")
        node.chmod(0o755)
        for name, cli in (("admin", "next"), ("screen", "vite"), ("pad", "vite")):
            app = self.root / "apps" / name
            (app / "node_modules/.bin").mkdir(parents=True)
            (app / "node_modules/.bin" / cli).touch()
            (app / "package.json").write_text('{"dependencies": {"demo": "1"}}')
            (app / "node_modules/demo").mkdir()
            (app / "node_modules/demo/package.json").write_text("{}")

    def launched(self, name):
        return json.loads((self.root / "apps" / name / "launch.json").read_text())

    def run_cli(self, *args, success=True):
        result = subprocess.run(self.command + list(args), cwd=self.cwd, env=self.env,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=15)
        self.assertEqual(result.returncode == 0, success, result.stdout)
        return result.stdout

    def start(self, *args, names=("api",)):
        with self.log.open("w") as output:
            process = subprocess.Popen(self.command + ["start", *args], cwd=self.cwd, env=self.env,
                                       stdout=output, stderr=subprocess.STDOUT)
        self.addCleanup(self.finish, process)
        deadline = time.monotonic() + 12
        while process.poll() is None and time.monotonic() < deadline:
            if all(f"{name} 就绪 " in self.log.read_text() for name in names):
                return process
            time.sleep(0.05)
        self.fail(self.log.read_text())

    @staticmethod
    def finish(process):
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=12)

    def api(self, *, status=200, port=None):
        conn = http.client.HTTPConnection(dev.HOST, port or self.ports["api"], timeout=2)
        try:
            conn.request("GET", "/api/stations")
            response = conn.getresponse()
            self.assertEqual(response.status, status)
            return json.load(response)
        finally:
            conn.close()

    def assert_released(self, *names):
        for name in names:
            self.assert_port_released(self.ports[name])

    def assert_port_released(self, port):
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            probe.bind((dev.HOST, port))

    def test_api_only_driver_and_signal_exit(self):
        for driver in ("mysql", "dm"):
            with self.subTest(driver=driver):
                if driver == "dm":
                    self.env["POWER_DB_DRIVER"] = driver
                process = self.start("api")
                self.assertIn("使用 " + driver, self.log.read_text())
                self.assertEqual(self.api(), [{"id": "S1"}])
                process.send_signal(signal.SIGINT)
                self.assertEqual(process.wait(timeout=10), 0, self.log.read_text())
                self.assert_released("api")

    def test_api_failure_stops_frontends(self):
        self.frontends()
        self.env["TEST_EXIT"] = "api"
        output = self.run_cli("start", "--account-mode", "--with-pad", success=False)
        self.assertIn("api 意外退出（17）", output)
        self.assertNotIn(self.env["POWER_DB_PASSWORD"], output)
        self.assertNotIn(self.env["POWER_ACCOUNT_PASSWORD"], output)
        self.assert_released("api", "admin")
        self.assert_port_released(self.account_pad_port)

    def test_check_only_selected_dependencies(self):
        self.run_cli("check", "api")
        self.assertIn("Node.js", self.run_cli("check", "admin", success=False))
        self.frontends()
        self.env["TEST_NODE"] = "v21.9.0"
        self.assertIn("22.0", self.run_cli("check", "screen", success=False))
        self.env["TEST_NODE"] = "v22.0.0"
        self.run_cli("check", "screen")
        self.env["TEST_NODE"] = "v22.12.0"
        self.run_cli("check", "pad")
        self.assertIn("22.13", self.run_cli("check", "--with-pad", success=False))
        self.env["TEST_NODE"] = "v22.13.0"
        self.assertNotIn("pad=", self.run_cli("check"))
        self.assertIn("pad=", self.run_cli("check", "--with-pad"))
        (self.root / "apps/pad/node_modules/demo/package.json").unlink()
        self.assertIn("apps/pad ci", self.run_cli("start", "pad", success=False))
        self.assertFalse(self.state.exists())

    def test_default_database_and_account_mode(self):
        config = {"POWER_DB_DRIVER": "dm", "POWER_DB_PASSWORD": secrets.token_hex(),
                  "POWER_ACCOUNT_PASSWORD": secrets.token_hex(), "POWER_ACCOUNT_USER": secrets.token_hex(),
                  "POWER_RESTORE_PASSWORD": secrets.token_hex(), "POWER_TEST_MYSQL_PASSWORD": secrets.token_hex()}
        for flags in ([], ["--account-mode"]):
            with patch.object(sys, "argv", ["dev.py", "start", "api", *flags]):
                args = dev.options()
            with patch.dict(os.environ, config, clear=True), patch.object(dev.subprocess, "Popen") as popen:
                dev.launch("api", 0, 0, args.account_mode)
                self.assertEqual(popen.call_args.args[0], dev.API_COMMAND + ["--port", "0", *flags])
                env = popen.call_args.kwargs["env"]
                for key, value in config.items():
                    forward = key.startswith("POWER_DB_") or (flags and key.startswith("POWER_ACCOUNT_"))
                    self.assertEqual(env.get(key), value if forward else None)
                for name in ("admin", "screen", "pad"):
                    dev.launch(name, 0, 0, args.account_mode)
                    self.assertFalse(config.keys() & popen.call_args.kwargs["env"].keys())
        self.env["POWER_DB_DRIVER"] = marker = secrets.token_hex()
        for action in ("check", "start"):
            output = self.run_cli(action, "api", success=False)
            self.assertIn("POWER_DB_DRIVER", output)
            self.assertNotIn(marker, output)
        self.env["POWER_DB_DRIVER"] = "DM"
        self.run_cli("check", "api", "--account-mode")
        self.assertFalse(self.state.exists())

    def test_invalid_choices(self):
        for args in (("unknown",), ("api", "--api-port", "65536"), ("api", "unexpected-path"),
                     ("api", "admin", "--api-port", str(self.ports["admin"])),
                     ("pad", "--api-port", str(self.ports["pad"])),
                     ("screen", "--api-port", str(self.ports["admin"]))):
            with self.subTest(args=args):
                self.run_cli("check", *args, success=False)
        self.assertFalse(self.state.exists())

    def test_default_and_explicit_frontend_ports(self):
        # 只解析公开命令，不监听或探测实际开发端口。
        def ports(*args):
            with patch.object(sys, "argv", ["dev.py", *args]):
                return dev.options().ports

        account = ("--account-mode",)
        self.assertEqual(ports("start"), dict(api=8100, admin=3100, screen=5173))
        self.assertEqual(ports("start", "--with-pad"), dict(api=8100, admin=3100, screen=5173, pad=5180))
        self.assertEqual(ports("start", "api", "admin", "pad", "--api-port", "18100"),
                         dict(api=18100, admin=3100, pad=5180))
        self.assertEqual(ports("start", *account), dict(api=8100, admin=3100))
        self.assertEqual(ports("check", *account, "--with-pad"), dict(api=8100, admin=3100, pad=3101))
        self.assertEqual(ports("start", "api", "admin", "pad", *account, "--api-port", "8101"),
                         dict(api=8101, admin=3100, pad=3101))
        self.assertEqual(ports("start", "pad", *account), dict(pad=3101))
        self.assertEqual(ports("start", "admin", "--with-pad", *account), dict(admin=3100, pad=3101))
        self.assertEqual(ports("check", "screen", *account), dict(screen=3102))
        self.assertEqual(ports("start", "api", "admin", "screen", *account, "--api-port", "8101"),
                         dict(api=8101, admin=3100, screen=3102))
        self.assertEqual(ports("start", "api", "admin", "screen", *account, "--with-pad"),
                         dict(api=8100, admin=3100, screen=3102, pad=3101))

    def test_account_pad_preflight(self):
        self.frontends()
        account = ("--account-mode",)
        self.env["TEST_NODE"] = "v22.12.0"
        self.run_cli("check", "pad", *account)
        self.assertIn("22.13", self.run_cli("check", "--with-pad", *account, success=False))
        self.env["TEST_NODE"] = "v22.13.0"
        self.run_cli("check", *account)
        for names in (("api", "admin", "pad"), ("pad",)):
            with self.subTest(names=names):
                message = self.run_cli("check", *names, *account, "--api-port",
                                       str(self.account_pad_port), success=False)
                self.assertIn("pad 和 API 不能使用相同端口", message)
        with socket.socket() as other:
            other.bind((dev.HOST, self.account_pad_port))
            other.listen()
            self.run_cli("check", *account)
            self.run_cli("check", "pad")
            for action in ("check", "start"):
                message = self.run_cli(action, *account, "--with-pad", success=False)
                self.assertIn(f"pad {dev.HOST}:{self.account_pad_port} 不可用", message)
            with socket.create_connection(other.getsockname(), timeout=1):
                pass
        self.assertFalse((self.root / "local").exists())
        self.assertFalse(list(self.root.glob("apps/*/launch.json")))
        self.assert_released("api", "admin", "pad")

    def test_account_pad_environment_and_partial_stop(self):
        self.frontends()
        port = self.custom_api_port
        args = ("--account-mode", "--api-port", str(port))
        expected = f"http://{dev.HOST}:{port}/api"
        self.env.update(VITE_IDENTITY_MODE="demo", VITE_API_BASE="stale",
                        NEXT_PUBLIC_IDENTITY_MODE="demo", NEXT_PUBLIC_ACCOUNT_PAD="0")
        (self.root / "apps/pad/.env.local").write_text("VITE_IDENTITY_MODE=demo\nVITE_API_BASE=stale")
        (self.root / "apps/admin/.env.local").write_text(
            "NEXT_PUBLIC_IDENTITY_MODE=demo\nNEXT_PUBLIC_ACCOUNT_PAD=0\nNEXT_PUBLIC_API_BASE=stale")
        names = ("api", "admin", "pad")
        self.assertIn(f"pad={self.account_pad_port}", self.run_cli("check", *names, *args))
        self.assertFalse((self.root / "local").exists())
        process = self.start(*args, "--with-pad", names=names)
        self.assertIn("error", self.api(status=401, port=port))
        self.assertFalse((self.root / "apps/screen/launch.json").exists())
        command, env = self.launched("pad")
        self.assertEqual(command, ["node_modules/.bin/vite", "--host", dev.HOST,
                                   "--port", str(self.account_pad_port), "--strictPort"])
        self.assertEqual((env["VITE_IDENTITY_MODE"], env["VITE_API_BASE"]), ("local", expected))
        self.assertIsNone(env["NEXT_PUBLIC_ACCOUNT_PAD"])
        _, env = self.launched("admin")
        self.assertEqual(env["NEXT_PUBLIC_IDENTITY_MODE"], "local")
        self.assertEqual(env["NEXT_PUBLIC_API_BASE"], expected)
        self.assertEqual(env["NEXT_PUBLIC_ACCOUNT_PAD"], "1")
        self.assertEqual(env["NEXT_PUBLIC_ACCOUNT_SCREEN"], "0")
        self.assertIsNone(env["VITE_IDENTITY_MODE"])
        self.run_cli("stop", "pad")
        self.assert_port_released(self.account_pad_port)
        self.assertTrue(dev.ready("/", self.ports["admin"]))
        self.assertIn("error", self.api(status=401, port=port))
        self.run_cli("stop", "admin")
        self.assert_released("admin")
        self.assertIsNone(process.poll())
        self.log = self.root / "pad.log"
        pad = self.start("pad", *args, names=("pad",))
        self.assertEqual(self.launched("pad")[0], command)
        self.assertEqual(self.launched("pad")[1]["VITE_API_BASE"], expected)
        self.run_cli("stop", "api")
        self.assertEqual(process.wait(timeout=10), 0)
        self.assert_port_released(port)
        self.assertTrue(dev.ready("/", self.account_pad_port))
        self.run_cli("stop", "pad")
        self.assertEqual(pad.wait(timeout=10), 0, self.log.read_text())
        self.assert_port_released(self.account_pad_port)

    def test_account_screen_preflight(self):
        self.frontends()
        account = ("--account-mode",)
        port = self.account_screen_port
        for action in ("check", "start"):
            for names in (("api", "screen"), ("screen",)):
                message = self.run_cli(action, *names, *account, "--api-port", str(port), success=False)
                self.assertIn("screen 和 API 不能使用相同端口", message)
        with socket.socket() as other:
            other.bind((dev.HOST, port))
            other.listen()
            self.run_cli("check", *account, "--with-pad")
            self.run_cli("check", "screen")
            for action in ("check", "start"):
                message = self.run_cli(action, "api", "admin", "screen", *account, success=False)
                self.assertIn(f"screen {dev.HOST}:{port} 不可用", message)
            with socket.create_connection(other.getsockname(), timeout=1):
                pass
        self.assertFalse((self.root / "local").exists())
        self.assertFalse(list(self.root.glob("apps/*/launch.json")))
        self.assert_released("api", "admin", "screen")

    def test_account_screen_environment_lock_and_partial_stop(self):
        self.frontends()
        port = self.custom_api_port
        args = ("--account-mode", "--api-port", str(port))
        names = ("api", "admin", "screen")
        self.env.update(VITE_IDENTITY_MODE="demo", VITE_API_BASE="stale",
                        NEXT_PUBLIC_ACCOUNT_SCREEN="0", NEXT_PUBLIC_ACCOUNT_PAD="1")
        (self.root / "apps/screen/.env.local").write_text("VITE_IDENTITY_MODE=demo\nVITE_API_BASE=stale")
        (self.root / "apps/admin/.env.local").write_text("NEXT_PUBLIC_ACCOUNT_SCREEN=0")
        self.assertIn(f"screen={self.account_screen_port}", self.run_cli("check", *names, *args))
        self.assertFalse((self.root / "local").exists())
        process = self.start(*names, *args, names=names)
        command, env = self.launched("screen")
        self.assertEqual(command, ["node_modules/.bin/vite", "--host", dev.HOST,
                                   "--port", str(self.account_screen_port), "--strictPort"])
        expected = f"http://{dev.HOST}:{port}/api"
        self.assertEqual((env["VITE_IDENTITY_MODE"], env["VITE_API_BASE"]), ("local", expected))
        self.assertIsNone(env["NEXT_PUBLIC_ACCOUNT_SCREEN"])
        self.assertIsNone(env["NEXT_PUBLIC_ACCOUNT_PAD"])
        _, env = self.launched("admin")
        self.assertEqual(env["NEXT_PUBLIC_API_BASE"], expected)
        self.assertEqual(env["NEXT_PUBLIC_IDENTITY_MODE"], "local")
        self.assertEqual(env["NEXT_PUBLIC_ACCOUNT_SCREEN"], "1")
        self.assertEqual(env["NEXT_PUBLIC_ACCOUNT_PAD"], "0")
        # 演示端口仍空闲，两种模式必须共用模块锁。失败不得请求停止原服务。
        self.assert_released("screen")
        for action in ("check", "start"):
            self.assertIn("screen 已由本仓库", self.run_cli(action, "screen", success=False))
        self.assertTrue(dev.ready("/", self.account_screen_port))
        self.run_cli("stop", "screen")
        self.assert_port_released(self.account_screen_port)
        self.assertTrue(dev.ready("/", self.ports["admin"]))
        self.assertIn("error", self.api(status=401, port=port))
        self.run_cli("stop", "api", "admin")
        self.assertEqual(process.wait(timeout=10), 0, self.log.read_text())
        self.assert_port_released(port)

    def test_standalone_account_screen_and_stale_lock(self):
        self.frontends()
        self.state.mkdir(parents=True)
        lock = self.state / "screen.lock"
        lock.write_bytes(b"stop\n")
        args = ("screen", "--account-mode")
        self.run_cli("check", *args)
        self.assertEqual(lock.read_bytes(), b"stop\n")
        process = self.start(*args, names=("screen",))
        _, env = self.launched("screen")
        self.assertEqual(env["VITE_IDENTITY_MODE"], "local")
        self.assertEqual(env["VITE_API_BASE"], f"http://{dev.HOST}:{self.ports['api']}/api")
        self.assertEqual(lock.read_bytes(), b"")
        self.run_cli("stop", "screen")
        self.assertEqual(process.wait(timeout=10), 0, self.log.read_text())
        self.assert_port_released(self.account_screen_port)

    def test_account_screen_worker_exit_reclaims_only_its_batch(self):
        self.frontends()
        self.env["TEST_EXIT"] = "screen"
        with socket.socket() as other:
            other.bind((dev.HOST, self.ports["screen"]))
            other.listen()
            names = ("api", "admin", "screen", "pad")
            process = self.start("api", "admin", "screen", "--with-pad",
                                 "--account-mode", names=names)
            _, env = self.launched("admin")
            self.assertEqual((env["NEXT_PUBLIC_ACCOUNT_SCREEN"], env["NEXT_PUBLIC_ACCOUNT_PAD"]), ("1", "1"))
            (self.root / "apps/screen/exit").touch()
            self.assertEqual(process.wait(timeout=12), 1, self.log.read_text())
            self.assertIn("screen 意外退出（17）", self.log.read_text())
            self.assert_released("api", "admin")
            self.assert_port_released(self.account_screen_port)
            self.assert_port_released(self.account_pad_port)
            self.run_cli("check", *names, "--account-mode")
            with socket.create_connection(other.getsockname(), timeout=1):
                pass

    def test_port_conflict_and_unmanaged_listener(self):
        self.frontends()
        with socket.socket() as other:
            other.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            other.bind((dev.HOST, self.ports["screen"]))
            other.listen()
            error = self.run_cli("start", success=False)
            self.assertIn(str(self.ports["screen"]), error)
            self.assertFalse((self.root / "local").exists())
            self.state.mkdir(parents=True)
            (self.state / "screen.lock").write_text("stale")
            self.run_cli("stop")
            with socket.create_connection(other.getsockname(), timeout=1):
                pass
        self.assert_released("api", "admin")

    def test_stop_selected_and_idempotent(self):
        self.frontends()
        self.env.update(NEXT_PUBLIC_IDENTITY_MODE="local", NEXT_PUBLIC_ACCOUNT_PAD="1", NEXT_PUBLIC_ACCOUNT_SCREEN="1",
                        VITE_IDENTITY_MODE="local", VITE_API_BASE="stale")
        (self.root / "apps/pad/.env.local").write_text("VITE_IDENTITY_MODE=local\nVITE_API_BASE=stale")
        (self.root / "apps/screen/.env.local").write_text("VITE_IDENTITY_MODE=local\nVITE_API_BASE=stale")
        (self.root / "apps/admin/.env.local").write_text(
            "NEXT_PUBLIC_IDENTITY_MODE=local\nNEXT_PUBLIC_ACCOUNT_PAD=1\nNEXT_PUBLIC_ACCOUNT_SCREEN=1")
        process = self.start("--with-pad", names=self.ports)
        expected = f"http://{dev.HOST}:{self.ports['api']}/api"
        for name in ("admin", "screen", "pad"):
            command, env = self.launched(name)
            self.assertIn(dev.HOST, command)
            self.assertIn(str(self.ports[name]), command)
            if name == "admin":
                self.assertEqual(env["NEXT_PUBLIC_API_BASE"], expected)
                self.assertEqual(env["NEXT_PUBLIC_IDENTITY_MODE"], "demo")
                self.assertEqual(env["NEXT_PUBLIC_ACCOUNT_PAD"], "0")
                self.assertEqual(env["NEXT_PUBLIC_ACCOUNT_SCREEN"], "0")
            else:
                self.assertIsNone(env["NEXT_PUBLIC_IDENTITY_MODE"])
                self.assertIsNone(env["NEXT_PUBLIC_ACCOUNT_SCREEN"])
                self.assertIn("--strictPort", command)
                self.assertEqual(env["VITE_IDENTITY_MODE"], "demo")
                self.assertEqual(env["VITE_API_BASE"], expected if name == "pad" else "")
        self.run_cli("stop", "pad")
        self.assert_released("pad")
        self.assertTrue(self.api())
        self.run_cli("stop", "api")
        self.assert_released("api")
        self.assertIsNone(process.poll())
        self.run_cli("stop")
        self.assertEqual(process.wait(timeout=10), 0, self.log.read_text())
        self.run_cli("stop")
        self.assert_released(*self.ports)

    def test_worker_and_siblings_reclaimed_on_unexpected_exit(self):
        self.frontends()
        self.env["TEST_EXIT"] = "admin"
        process = self.start("api", "admin", names=("api", "admin"))
        (self.root / "apps/admin/exit").touch()
        self.assertEqual(process.wait(timeout=12), 1, self.log.read_text())
        self.assertIn("admin 意外退出（17）", self.log.read_text())
        self.assert_released("api", "admin")

    def test_timeout_reclaims_unresponsive_child(self):
        self.frontends()
        self.env["TEST_HANG"] = "screen"
        self.command[-1] = "import dev\ndev.START_TIMEOUT = 1\ndev.STOP_TIMEOUT = 0.25\n" + self.command[-1]
        for args, mode, port in (((), "demo", self.ports["screen"]),
                                 (("--account-mode",), "identity", self.account_screen_port)):
            with self.subTest(mode=mode):
                error = self.run_cli("start", "api", "screen", *args, success=False)
                self.assertIn("启动超时 screen", error)
                self.assert_released("api")
                self.assert_port_released(port)
                self.run_cli("check", "api", "screen", *args)

    def test_isolated_demo_pad_and_admin_follow_same_api(self):
        self.frontends()
        port = str(self.custom_api_port)
        self.env.update(VITE_IDENTITY_MODE="local", VITE_API_BASE="stale")
        process = self.start("api", "admin", "pad", "--api-port", port,
                             names=("api", "admin", "pad"))
        expected = f"http://{dev.HOST}:{port}/api"
        _, env = self.launched("pad")
        self.assertEqual((env["VITE_IDENTITY_MODE"], env["VITE_API_BASE"]), ("demo", expected))
        self.assertEqual(self.launched("admin")[1]["NEXT_PUBLIC_API_BASE"], expected)
        self.run_cli("stop")
        self.assertEqual(process.wait(timeout=10), 0)

    def test_independent_launchers_and_api_port(self):
        self.frontends()
        custom = str(self.ports["pad"])
        api = self.start("api", "--api-port", custom)
        self.assertIn(f":{custom}/api/stations", self.log.read_text())
        self.assertIn("已由本仓库", self.run_cli("start", "api", success=False))
        self.log = self.root / "admin.log"
        admin = self.start("admin", "--api-port", custom, names=("admin",))
        _, env = self.launched("admin")
        self.assertEqual(env["NEXT_PUBLIC_IDENTITY_MODE"], "demo")
        self.assertEqual(env["NEXT_PUBLIC_API_BASE"], f"http://{dev.HOST}:{custom}/api")
        self.run_cli("stop", "admin")
        self.assertEqual(admin.wait(timeout=10), 0, self.log.read_text())
        self.assertIsNone(api.poll())
        api.send_signal(signal.SIGHUP)
        self.assertEqual(api.wait(timeout=10), 0)
        self.assert_released("pad", "admin")

    def test_account_and_demo_mode_switch(self):
        self.frontends()
        port = self.custom_api_port
        args = ("--account-mode", "--api-port", str(port))
        self.run_cli("check", "api", "admin", *args)
        self.env.update(NEXT_PUBLIC_ACCOUNT_PAD="1", NEXT_PUBLIC_ACCOUNT_SCREEN="1")
        (self.root / "apps/admin/.env.local").write_text("NEXT_PUBLIC_ACCOUNT_PAD=1\nNEXT_PUBLIC_ACCOUNT_SCREEN=1")
        process = self.start(*args, names=("api", "admin"))
        _, env = self.launched("admin")
        self.assertEqual(env["NEXT_PUBLIC_IDENTITY_MODE"], "local")
        self.assertEqual(env["NEXT_PUBLIC_API_BASE"], f"http://{dev.HOST}:{port}/api")
        self.assertEqual(env["NEXT_PUBLIC_ACCOUNT_PAD"], "0")
        self.assertEqual(env["NEXT_PUBLIC_ACCOUNT_SCREEN"], "0")
        self.assertFalse((self.root / "apps/screen/launch.json").exists())
        self.assertFalse((self.root / "apps/pad/launch.json").exists())
        self.assertIn("error", self.api(status=401, port=port))
        self.assertFalse(dev.ready("/api/stations", port))
        self.run_cli("stop", "api", "admin")
        self.assertEqual(process.wait(timeout=10), 0, self.log.read_text())
        self.env["NEXT_PUBLIC_IDENTITY_MODE"] = "local"
        process = self.start("api", "admin", names=("api", "admin"))
        _, env = self.launched("admin")
        self.assertEqual(env["NEXT_PUBLIC_IDENTITY_MODE"], "demo")
        self.assertEqual(env["NEXT_PUBLIC_ACCOUNT_PAD"], "0")
        self.assertEqual(env["NEXT_PUBLIC_API_BASE"], f"http://{dev.HOST}:{self.ports['api']}/api")
        self.assertTrue(self.api())
        self.assertFalse(dev.ready("/api/stations", self.ports["api"], account_mode=True))
        self.run_cli("stop")
        self.assertEqual(process.wait(timeout=10), 0, self.log.read_text())

    def test_independent_account_api_and_admin(self):
        api = self.start("api", "--account-mode")
        self.assertIn("error", self.api(status=401))
        self.frontends()
        self.log = self.root / "admin.log"
        admin = self.start("admin", "--account-mode", names=("admin",))
        _, env = self.launched("admin")
        self.assertEqual(env["NEXT_PUBLIC_API_BASE"], f"http://{dev.HOST}:{self.ports['api']}/api")
        self.assertEqual(env["NEXT_PUBLIC_IDENTITY_MODE"], "local")
        self.assertEqual(env["NEXT_PUBLIC_ACCOUNT_PAD"], "0")
        self.run_cli("stop", "api")
        self.assertEqual(api.wait(timeout=10), 0)
        self.assertIsNone(admin.poll())
        self.run_cli("stop", "admin")
        self.assertEqual(admin.wait(timeout=10), 0)

    def test_account_module_selection(self):
        self.frontends()
        self.assertNotIn("screen=", self.run_cli("check", "--account-mode"))
        self.assertIn("--account-mode", self.run_cli("stop", "screen", "--account-mode", success=False))
        self.assertFalse((self.root / "local").exists())
        self.env["POWER_DB_DRIVER"] = "invalid"
        self.run_cli("check", "admin", "screen", "pad", "--account-mode")


if __name__ == "__main__":
    unittest.main()
