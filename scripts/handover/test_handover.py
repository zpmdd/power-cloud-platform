"""使用当前提交归档、临时虚构库和模拟的前端命令，无需 Node 或 npm 缓存。"""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import handover as h


class HandoverTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.commit = subprocess.check_output(
            ["git", "-C", str(h.verify.ROOT), "rev-parse", "HEAD"], text=True).strip()

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.work = Path(directory.name)
        self.report = self.work / "summary.json"
        self.env = dict(TMPDIR=str(self.work), npm_config_cache=str(self.work),
                        NEXT_PUBLIC_API_BASE="fictional-marker", VITE_IDENTITY_MODE="local")

    def cli(self, *args, expected=0):
        output = io.StringIO()
        with patch.object(sys, "argv", ["handover", *args, "--json", str(self.report)]), \
                patch.object(h.signal, "signal"), patch.dict(os.environ, self.env), \
                redirect_stderr(output), redirect_stdout(output):
            self.assertEqual(h.main(), expected)
        self.assertNotIn("fictional-marker", output.getvalue())
        self.assertNotIn(str(self.work), output.getvalue())
        self.assertFalse(list(self.work.glob("pch-*")))
        return output.getvalue()

    def result(self, status):
        raw = self.report.read_text("utf-8")
        self.assertNotIn("/", raw)
        self.assertNotIn("fictional-marker", raw)
        data = json.loads(raw)
        self.assertEqual(data["status"], status)
        self.assertEqual(set(data), {"commit", "scope", "mode", "versions", "checks", "status"})
        for check in data["checks"]:
            self.assertLessEqual(set(check), {"name", "status", "hint", "ms"})
            self.assertGreaterEqual(check["ms"], 0)
        return data

    def test_real_cli_api_from_committed_snapshot(self):
        process = subprocess.run(
            [sys.executable, "-B", str(h.HERE / "handover.py"), self.commit[:12],
             "--api-only", "--json", str(self.report)], cwd=self.work, timeout=60,
            env=dict(os.environ, **self.env), capture_output=True, text=True)
        self.assertEqual(process.returncode, 0, process.stdout)
        self.assertEqual(list(self.work.iterdir()), [self.report])
        data = self.result("passed")
        self.assertEqual((data["commit"], data["scope"], data["mode"]), (self.commit, "api", "smoke"))
        self.assertTrue(all(item["status"] == "passed" for item in data["checks"]))
        self.assertIn("跨站拒绝", process.stdout)

    def test_cli_help_and_bad_arguments_with_closed_pipes(self):
        for flags, expected in ((["--help"], 0), ([], 2), (["HEAD", "--unknown"], 2),
                                (["HEAD", "--json"], 2)):
            with self.subTest(flags=flags):
                args = [sys.executable, "-B", str(h.HERE / "handover.py"), *flags]
                env = dict(os.environ, **self.env)
                normal = subprocess.run(args, cwd=self.work, env=env, capture_output=True, timeout=10)
                self.assertEqual(normal.returncode, expected)
                self.assertIn(b"--api-only", normal.stderr if expected else normal.stdout)
                self.assertFalse(normal.stdout if expected else normal.stderr)
                read, write = os.pipe()
                os.close(read)
                with os.fdopen(write, "wb") as pipe:
                    closed = subprocess.run(args, cwd=self.work, env=env, stdout=pipe, stderr=pipe, timeout=10)
                self.assertEqual(closed.returncode, expected)
        self.assertEqual(list(self.work.iterdir()), [])

    def test_bad_arguments_do_not_echo_values_or_replace_a_report_destination(self):
        other = self.work / "fictional-marker.json"
        base = [sys.executable, "-B", str(h.HERE / "handover.py"), "HEAD", "--check-only", "--api-only"]
        for flags in (["--unknown", str(other)], ["--json", str(other), f"--json={self.report}"]):
            with self.subTest(option=flags[0]):
                process = subprocess.run(base + flags, cwd=self.work, env=dict(os.environ, **self.env),
                                         text=True, capture_output=True, timeout=30)
                self.assertEqual(process.returncode, 2)
                self.assertFalse(process.stdout)
                self.assertNotIn(str(self.work), process.stderr)
                self.assertNotIn("fictional-marker", process.stderr)
                self.assertIn("--help", process.stderr)
                self.assertEqual(list(self.work.iterdir()), [])

    def test_closed_progress_pipe_preserves_outcome_and_cleanup(self):
        for phase, revision, expected in (("before", self.commit, 0), ("probe", self.commit, 0),
                                          ("failure", "fictional-marker", 1)):
            with self.subTest(phase=phase):
                target = self.work / (phase + ".json")
                args = [sys.executable, "-B", str(h.HERE / "handover.py"), revision,
                        "--api-only", "--json", str(target)]
                env = dict(os.environ, **self.env)
                if phase == "probe":
                    with subprocess.Popen(args, cwd=self.work, env=env, stdout=subprocess.PIPE,
                                          stderr=subprocess.PIPE) as proc:
                        for line in proc.stdout:
                            if line.startswith("→ API 站点".encode()):
                                break
                        else:
                            self.fail("未进入 API 试启")
                        proc.stdout.close()
                        code = proc.wait(timeout=60)
                        self.assertNotIn(b"BrokenPipeError", proc.stderr.read())
                else:
                    read, write = os.pipe()
                    os.close(read)
                    with os.fdopen(write, "wb") as pipe:
                        code = subprocess.run(args, cwd=self.work, env=env, stdout=pipe, stderr=pipe,
                                              timeout=60).returncode
                result = json.loads(target.read_text("utf-8"))
                self.assertEqual(code, expected)
                self.assertEqual(result["status"], "failed" if expected else "passed")
                self.assertEqual(result["checks"][-1]["name"], "清理临时目录")
                self.assertEqual(result["checks"][-1]["status"], "passed")
                self.assertFalse(any(self.work.glob("pch-*")))

    def test_bad_revision_never_runs_or_echoes_input(self):
        with patch.object(h, "dependencies") as install:
            self.cli("fictional-marker", expected=1)
            install.assert_not_called()
        self.assertIsNone(self.result("failed")["commit"])

    def test_missing_entry_rejected_before_install(self):
        snapshot = h.verify.snapshot

        def incomplete(*args):
            source, sha = snapshot(*args)
            (source / "apps/pad/src/main.tsx").unlink()
            return source, sha

        with patch.object(h.verify, "snapshot", incomplete), patch.object(h, "dependencies") as install:
            self.cli(self.commit, "--check-only", expected=1)
            install.assert_not_called()
        self.assertEqual(self.result("failed")["commit"], self.commit)

    def test_check_only_uses_clean_offline_install_and_no_ports(self):
        installs = []

        def command(cmd, cwd, env, **options):
            self.assertNotIn("NEXT_PUBLIC_API_BASE", env)
            self.assertNotIn("VITE_IDENTITY_MODE", env)
            self.assertEqual(env["npm_config_offline"], "true")
            if cmd[1] == "--version":
                return "v22.12.0" if cmd[0] == "node" else "10.1.0"
            if cmd[:2] == ["npm", "ci"]:
                self.assertIn("--offline", cmd)
                self.assertIn("--ignore-scripts", cmd)
                self.assertTrue((cwd / "package-lock.json").is_file())
                self.assertFalse((cwd / "node_modules").exists())
                installs.append(cwd)

        with patch.object(h, "run", command), patch.object(h, "smoke") as smoke:
            self.cli(self.commit, "--check-only")
            smoke.assert_not_called()
        self.assertEqual([cwd.name for cwd in installs], list(h.verify.APPS))
        self.assertFalse(any(cwd.exists() for cwd in installs))
        self.assertEqual(self.result("passed")["mode"], "check")

    def test_old_node_or_missing_npm_stops_before_install(self):
        with patch.object(h, "run", side_effect=[None, "v22.11.0"]) as run:
            self.assertIn("--api-only", self.cli(self.commit, expected=1))
            self.assertEqual(run.call_count, 2)
        self.assertEqual(self.result("failed")["versions"]["node"], "v22.11.0")
        self.report.unlink()
        with patch.object(h, "run", side_effect=[None, "v22.12.0", FileNotFoundError("fictional-marker")]):
            self.assertIn("npm", self.cli(self.commit, expected=1))

    def test_failed_install_does_not_start_services_or_publish_diagnostics(self):
        errors = [None, "v24.0.0", "11.0.0", RuntimeError("fictional-marker")]
        with patch.object(h, "run", side_effect=errors), patch.object(h, "launch") as launch:
            self.assertIn("npm_config_cache", self.cli(self.commit, expected=1))
            launch.assert_not_called()
        self.assertEqual(self.result("failed")["checks"][-2]["name"], "admin 离线依赖")

    def test_probe_failure_and_interruption_release_real_listener(self):
        for exception, code, status in ((TimeoutError("fictional-marker"), 1, "failed"),
                                        (KeyboardInterrupt(), 130, "interrupted")):
            with self.subTest(status=status), patch.object(h, "probe_api", side_effect=exception) as probe:
                self.cli(self.commit, "--api-only", expected=code)
                h.dev.check_ports({"api": probe.call_args.args[0]})
                tail = self.result(status)["checks"][-3:]
                self.assertEqual([item["status"] for item in tail], [status, "passed", "passed"])
                self.report.unlink()

    def test_existing_symlink_or_late_destination_is_never_overwritten(self):
        with patch.object(h.verify, "ROOT", self.work.resolve()), patch.object(h, "execute") as execute:
            self.cli(self.commit, expected=1)
            execute.assert_not_called()
            self.assertFalse(self.report.exists())
        self.report.write_text("keep")
        with patch.object(h, "execute") as execute:
            self.cli(self.commit, expected=1)
            self.assertEqual(self.report.read_text(), "keep")
            self.report.unlink()
            self.report.symlink_to(self.work / "absent")
            self.cli(self.commit, expected=1)
            self.assertTrue(self.report.is_symlink())
            execute.assert_not_called()
        self.report.unlink()
        with patch.object(h, "execute", side_effect=lambda *_: self.report.write_text("late")):
            self.cli(self.commit, expected=1)
        self.assertEqual(self.report.read_text(), "late")

    def test_wrong_site_or_totals_fail_even_with_http_success(self):
        wrong = dict(stationId="S1", month="2026-11", days=[dict(kwh=1)] * 30, actualKwh=30)
        for rows in ([{"id": "S2"}], [{"id": "S1"}]):
            with patch.object(h, "get", side_effect=[rows, wrong]), self.assertRaises(RuntimeError):
                h.probe_api(0)


if __name__ == "__main__":
    unittest.main()
