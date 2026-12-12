"""在临时仓库中运行真实虚构 API 和替身前端，不接触开发端口。"""
from contextlib import ExitStack
import http.client
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest

if __package__:
    from . import dev
else:
    import dev


# 替身只模拟命令行和 HTTP 监听。admin 还可以模拟组长退出、工作进程仍监听。
NODE = """#!/usr/bin/env python3
import json, os, signal, subprocess, sys, time
from pathlib import Path
if sys.argv[1] == "--version":
    print(os.environ.get("TEST_NODE", "v22.12.0"))
    sys.exit(0)
Path("launch.json").write_text(json.dumps([sys.argv[1:], os.getenv("NEXT_PUBLIC_API_BASE")]))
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
        tmp = tempfile.TemporaryDirectory(prefix="虚构 演示 ", dir=Path(__file__).resolve().parent)
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for directory in ("services", "modules"):
            (self.root / directory).symlink_to(dev.ROOT / directory, target_is_directory=True)
        self.state = self.root / "local/dev"
        self.bin = self.root / "bin"
        self.bin.mkdir()
        (self.bin / "python3").symlink_to(sys.executable)
        self.env = dict(os.environ, PATH=str(self.bin), PYTHONDONTWRITEBYTECODE="1")
        self.ports = {}
        with ExitStack() as stack:
            for name in dev.PORTS:
                probe = stack.enter_context(socket.socket())
                probe.bind((dev.HOST, 0))
                self.ports[name] = probe.getsockname()[1]
        # 只在子进程中替换项目路径和端口，命令解析、依赖检查、服务及信号处理走真实入口。
        self.command = [sys.executable, "-B", "-c", f"""
import dev, sys
dev.ROOT = dev.Path({str(self.root)!r})
dev.STATE = dev.ROOT / 'local/dev'
dev.PORTS = {self.ports!r}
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

    def api(self, path="/api/stations", body=None):
        conn = http.client.HTTPConnection(dev.HOST, self.ports["api"], timeout=2)
        try:
            conn.request("POST" if body else "GET", path, body)
            response = conn.getresponse()
            self.assertEqual(response.status, 200)
            return json.load(response)
        finally:
            conn.close()

    def assert_released(self, *names):
        for name in names:
            with socket.socket() as probe:
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                probe.bind((dev.HOST, self.ports[name]))

    def test_api_only_temporary_and_persistent_data(self):
        # 不提供 Node。持久库里的虚构任务在临时库中不可见，重启后仍在。
        path = "/api/stations/S1/tasks"
        process = self.start("api", "--api-port", str(self.ports["api"]))
        self.assertEqual([row["id"] for row in self.api()], ["S1"])
        task = self.api(path, '{"planId":"S1-P1"}')
        process.send_signal(signal.SIGINT)
        self.assertEqual(process.wait(timeout=10), 0, self.log.read_text())
        self.assert_released("api")
        process = self.start("api", "--temp-db")
        self.assertNotIn(task["id"], [row["id"] for row in self.api(path)])
        self.assertEqual(len(list(self.state.glob("demo-*/demo.sqlite"))), 1)
        process.terminate()
        self.assertEqual(process.wait(timeout=10), 0, self.log.read_text())
        self.assertEqual(list(self.state.glob("demo-*")), [])
        process = self.start("api")
        self.assertIn(task["id"], [row["id"] for row in self.api(path)])
        self.run_cli("stop")
        self.assertEqual(process.wait(timeout=10), 0, self.log.read_text())
        self.assert_released("api")

    def test_check_only_selected_dependencies(self):
        self.run_cli("check", "api")
        self.assertIn("Node.js", self.run_cli("check", "admin", success=False))
        self.frontends()
        self.env["TEST_NODE"] = "v21.9.0"
        self.assertIn("22.0", self.run_cli("check", "screen", success=False))
        self.env["TEST_NODE"] = "v22.0.0"
        self.assertNotIn("pad=", self.run_cli("check"))
        self.assertIn("22.12", self.run_cli("check", "--with-pad", success=False))
        self.env["TEST_NODE"] = "v22.12.0"
        self.assertIn("pad=", self.run_cli("check", "--with-pad"))
        (self.root / "apps/pad/node_modules/demo/package.json").unlink()
        self.assertIn("apps/pad ci", self.run_cli("start", "pad", success=False))
        self.assertFalse(self.state.exists())

    def test_invalid_choices(self):
        for args in (("unknown",), ("api", "--api-port", "65536"), ("pad", "--temp-db"),
                     ("api", "admin", "--api-port", str(self.ports["admin"])),
                     ("screen", "--api-port", str(self.ports["admin"]))):
            with self.subTest(args=args):
                self.run_cli("check", *args, success=False)
        self.assertFalse(self.state.exists())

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
        process = self.start("--with-pad", "--temp-db", names=self.ports)
        for name in ("admin", "screen", "pad"):
            command, base = json.loads((self.root / "apps" / name / "launch.json").read_text())
            self.assertIn(dev.HOST, command)
            self.assertIn(str(self.ports[name]), command)
            if name == "admin":
                self.assertEqual(base, f"http://{dev.HOST}:{self.ports['api']}/api")
            else:
                self.assertIn("--strictPort", command)
        self.run_cli("stop", "pad")
        self.assert_released("pad")
        self.assertTrue(self.api())
        self.run_cli("stop", "api")
        self.assert_released("api")
        self.assertFalse(list(self.state.glob("demo-*")))
        self.assertIsNone(process.poll())
        self.run_cli("stop")
        self.assertEqual(process.wait(timeout=10), 0, self.log.read_text())
        self.run_cli("stop")
        self.assert_released(*self.ports)

    def test_worker_and_siblings_reclaimed_on_unexpected_exit(self):
        self.frontends()
        self.env["TEST_EXIT"] = "admin"
        process = self.start("api", "admin", "--temp-db", names=("api", "admin"))
        (self.root / "apps/admin/exit").touch()
        self.assertEqual(process.wait(timeout=12), 1, self.log.read_text())
        self.assertIn("admin 意外退出（17）", self.log.read_text())
        self.assertFalse(list(self.state.glob("demo-*")))
        self.assert_released("api", "admin")

    def test_timeout_reclaims_unresponsive_child(self):
        self.frontends()
        self.env["TEST_HANG"] = "screen"
        self.command[-1] = "import dev\ndev.START_TIMEOUT = 1\ndev.STOP_TIMEOUT = 0.25\n" + self.command[-1]
        error = self.run_cli("start", "api", "screen", "--temp-db", success=False)
        self.assertIn("启动超时 screen", error)
        self.assertFalse(list(self.state.glob("demo-*")))
        self.assert_released("api", "screen")

    def test_independent_launchers_and_api_port(self):
        self.frontends()
        custom = str(self.ports["pad"])
        api = self.start("api", "--temp-db", "--api-port", custom)
        self.assertIn(f":{custom}/api/stations", self.log.read_text())
        self.assertIn("已由本仓库", self.run_cli("start", "api", "--temp-db", success=False))
        self.log = self.root / "admin.log"
        admin = self.start("admin", "--api-port", custom, names=("admin",))
        _, base = json.loads((self.root / "apps/admin/launch.json").read_text())
        self.assertEqual(base, f"http://{dev.HOST}:{custom}/api")
        self.run_cli("stop", "admin")
        self.assertEqual(admin.wait(timeout=10), 0, self.log.read_text())
        self.assertIsNone(api.poll())
        api.send_signal(signal.SIGHUP)
        self.assertEqual(api.wait(timeout=10), 0)
        self.assertFalse(list(self.state.glob("demo-*")))
        self.assert_released("pad", "admin")


if __name__ == "__main__":
    unittest.main()
