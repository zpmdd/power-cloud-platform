"""离线检查验证流程，不安装依赖、不启动服务或构建。"""
import io
import os
import sys
import tempfile
import unittest
from contextlib import ExitStack, nullcontext, redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import verify
import isolated


class VerifyTest(unittest.TestCase):
    def test_docker_requires_and_pins_a_local_socket(self):
        with patch.dict(os.environ, {"DOCKER_HOST": "tcp://example.invalid:2376"}, clear=True), \
                patch.object(isolated, "docker") as docker:
            with self.assertRaisesRegex(RuntimeError, "本机 Docker"):
                isolated.local_docker_env()
            docker.assert_not_called()
            os.environ["DOCKER_CONTEXT"] = "example"
            docker.return_value = "ssh://example.invalid"
            with self.assertRaisesRegex(RuntimeError, "本机 Docker"):
                isolated.local_docker_env()
            docker.return_value = "unix:///example/docker.sock"
            self.assertEqual(isolated.local_docker_env(), {"DOCKER_HOST": docker.return_value})

    def test_mixed_or_unreadable_revision_never_reaches_archive(self):
        for status in (0, 2):
            with self.subTest(status=status), tempfile.TemporaryDirectory() as tmp:
                work = Path(tmp)
                with patch.object(verify.subprocess, "run", side_effect=[
                        SimpleNamespace(stdout="b" * 40, returncode=0), SimpleNamespace(returncode=status)
                ]) as run, self.assertRaisesRegex(RuntimeError, "原生双库版本"):
                    verify.snapshot(work, SimpleNamespace(commit="HEAD"), verify.environment(work), lambda *a, **kw: None)
                self.assertIn("grep", run.call_args.args[0])
                self.assertFalse((work / "source").exists())

    def cli(self, *args, failures=None, node="v22.12.0", licenses=True, self_tests=False, notices=False, recovery=False):
        self.started = []
        output = io.StringIO()

        def snapshot(work, options, env):
            self.work = work
            source = work / "source"
            if self_tests:
                test = source / "scripts/verify/test_verify.py"
                test.parent.mkdir(parents=True)
                test.touch()
            if recovery:
                test = source / "scripts/recovery/test_recover.py"
                test.parent.mkdir(parents=True)
                test.touch()
            if licenses:
                script = source / "apps/admin/scripts/check-licenses.mjs"
                script.parent.mkdir(parents=True)
                script.touch()
            if notices:
                for app, name in (("pad", "THIRD-PARTY-NOTICES.txt"), ("screen", "licenses.txt")):
                    folder = source / "apps" / app
                    folder.mkdir(parents=True)
                    (folder / "README.md").write_text(name, encoding="utf-8")
            return source, "a" * 40

        def run(label, command, cwd, env, verbose, **kwargs):
            if label in ("admin API 联调", "pad 自动化测试", "screen API 联调", "services/api"):
                self.assertIn("POWER_TEST_MYSQL_PORT", env)
            elif label.startswith(("admin ", "pad ", "screen ")):
                self.assertNotIn("POWER_TEST_MYSQL_PORT", env)
            self.started.append(label)
            if failures and label in failures:
                raise failures[label]

        with ExitStack() as stack:
            stack.enter_context(redirect_stdout(output))
            stack.enter_context(redirect_stderr(output))
            stack.enter_context(patch.object(sys, "argv", ["verify.py", *args]))
            stack.enter_context(patch.object(verify.signal, "signal"))
            stack.enter_context(patch.object(verify, "snapshot", snapshot))
            stack.enter_context(patch.object(verify, "mysql", return_value=nullcontext({"POWER_TEST_MYSQL_PORT": "1"})))
            stack.enter_context(patch.object(verify, "run", run))
            stack.enter_context(patch.object(verify.subprocess, "check_output", return_value=node))
            stack.enter_context(patch.dict(os.environ, npm_config_cache=tempfile.gettempdir()))
            code = verify.main()
        self.assertFalse(self.work.exists())
        self.output = output.getvalue()
        return code

    def test_combines_separate_test_processes_without_hiding_an_empty_one(self):
        def run(summary, python=False):
            output = io.StringIO()
            with redirect_stdout(output):
                verify.run("本机联调", [sys.executable, "-c", "print(" + repr(summary) + ")"],
                           None, os.environ, False, unittest=python)
            return output.getvalue()

        self.assertIn("7 项测试", run("ℹ tests 5\n# tests 2"))
        self.assertIn("3 项测试", run("Ran 3 tests in 0.2s"))
        self.assertIn("通过 · 3 项测试 · 另跳过 2 项测试",
                      run("Ran 5 tests in 0.2s\n\nOK (skipped=2)", python=True))
        with self.assertRaisesRegex(RuntimeError, "未发现测试"):
            run("Ran 2 tests in 0.2s\n\nOK (skipped=2)", python=True)
        self.assertIn("4 项测试", run("  Tests  4 passed"))
        for result in ("# tests 0\n# tests 4", "ℹ tests 3\nℹ tests 0"):
            with self.subTest(result=result), self.assertRaisesRegex(RuntimeError, "未发现测试"):
                run(result)

    def test_frontend_tests_must_report_results_even_after_exit_zero(self):
        for command in (["npm", "test"], ["npm", "run", "test:api"]):
            with self.subTest(command=command), redirect_stdout(io.StringIO()), patch.object(verify.subprocess, "Popen") as popen:
                process = popen.return_value.__enter__.return_value
                process.returncode = 0
                process.communicate.return_value = ("没有运行用例", None)
                with self.assertRaisesRegex(RuntimeError, "缺少测试结果"):
                    verify.run("前端用例", command, None, os.environ, False)

    def test_default_stops_on_first_failure(self):
        self.assertEqual(self.cli(failures={"services/api": RuntimeError("测试失败")}), 1)
        self.assertEqual(self.started, ["services/api"])
        self.assertIn("测试失败", self.output)
        self.assertNotIn("验证汇总", self.output)

    def test_multiple_failures_do_not_block_other_suites_or_frontends(self):
        failures = {"services/api": RuntimeError("接口失败"), "modules": OSError("模块失败")}
        self.assertEqual(self.cli("--keep-going", failures=failures), 1)
        self.assertEqual(self.started[:4], list(verify.SUITES))
        self.assertIn("admin 依赖声明与构建字体", self.started)
        self.assertIn("screen 生产构建", self.started)
        self.assertIn("失败 2 项\n  - services/api\n  - modules", self.output)
        self.assertIn("跳过 0 项", self.output)
        self.assertNotIn("所选验证全部通过", self.output)

    def test_failed_install_skips_only_its_app(self):
        failures = {"admin 安装锁定依赖": RuntimeError("缺包")}
        self.assertEqual(self.cli("--frontend-only", "--keep-going", failures=failures), 1)
        self.assertEqual([s for s in self.started if s.startswith("admin")], list(failures))
        self.assertIn("pad 生产构建", self.started)
        self.assertIn("screen API 联调", self.started)
        self.assertIn("跳过 6 项", self.output)
        self.assertIn("admin 生产构建（admin 安装锁定依赖未通过）", self.output)

    def test_independent_checks_continue_but_media_needs_build(self):
        failures = {"admin Biome": OSError(), "admin 生产构建": RuntimeError(),
                    "pad 自动化测试": RuntimeError()}
        self.assertEqual(self.cli("--frontend-only", "--keep-going", failures=failures), 1)
        self.assertIn("admin TypeScript", self.started)
        self.assertIn("admin 自动化测试", self.started)
        self.assertNotIn("admin 依赖声明与构建字体", self.started)
        self.assertIn("pad 生产构建", self.started)
        self.assertIn("screen 生产构建", self.started)
        self.assertIn("失败 3 项", self.output)
        self.assertIn("跳过 1 项", self.output)

    def test_invalid_node_skips_all_frontend_commands(self):
        self.assertEqual(self.cli("--keep-going", node="v22.0.0"), 1)
        self.assertEqual(self.started, list(verify.SUITES))
        self.assertIn("失败 1 项\n  - 前端运行环境", self.output)
        self.assertIn("跳过 14 项", self.output)

    def test_notices_require_the_corresponding_build(self):
        failures = {"pad 生产构建": RuntimeError(), "screen 第三方许可": RuntimeError()}
        self.assertEqual(self.cli("--frontend-only", "--keep-going", notices=True, failures=failures), 1)
        self.assertNotIn("pad 第三方许可", self.started)
        self.assertIn("pad 第三方许可（pad 生产构建未通过）", self.output)
        self.assertEqual(self.started[-2:], ["screen 生产构建", "screen 第三方许可"])
        self.assertIn("失败 2 项", self.output)
        self.assertEqual(self.cli("--frontend-only", notices=True,
                                  failures={"pad 第三方许可": RuntimeError()}), 1)
        self.assertEqual(self.started[-2:], ["pad 生产构建", "pad 第三方许可"])

    def test_success_only_reports_selected_steps(self):
        self.assertEqual(self.cli("--server-only", "--keep-going"), 0)
        self.assertEqual(self.started, list(verify.SUITES))
        self.assertIn("通过 4 项", self.output)
        self.assertIn("失败 0 项", self.output)
        self.assertIn("跳过 0 项", self.output)
        self.assertEqual(self.cli("--frontend-only", "--keep-going", licenses=False), 0)
        self.assertNotIn("依赖声明与构建字体", self.output)
        self.assertNotIn("第三方许可", self.output)
        self.assertIn("跳过 0 项", self.output)

    def test_interrupt_is_not_a_step_failure(self):
        self.assertEqual(self.cli("--keep-going", failures={"services/api": KeyboardInterrupt()}), 130)
        self.assertEqual(self.started, ["services/api"])
        self.assertIn("验证已中断", self.output)

    def test_snapshot_self_tests_run_once_only_with_python_suites(self):
        self.assertEqual(self.cli("--backend-only", "--keep-going", self_tests=True), 0)
        self.assertEqual(self.started, [*verify.SUITES, "scripts/verify"])
        self.assertIn("通过 5 项", self.output)
        failures = {"scripts/verify": RuntimeError("自测失败")}
        self.assertEqual(self.cli("--keep-going", self_tests=True, failures=failures), 1)
        self.assertEqual(self.started.count("scripts/verify"), 1)
        self.assertIn("screen 生产构建", self.started)
        self.assertEqual(self.cli("--frontend-only", self_tests=True), 0)
        self.assertNotIn("scripts/verify", self.started)

    def test_recovery_uses_the_selected_snapshot(self):
        self.assertEqual(self.cli("--backend-only", self_tests=True, recovery=True), 0)
        self.assertEqual(self.started, [*verify.SUITES, "scripts/verify", "scripts/recovery"])
        self.assertEqual(self.cli("--frontend-only", recovery=True), 0)
        self.assertNotIn("scripts/recovery", self.started)
        failures = {"scripts/recovery": RuntimeError("重建失败")}
        self.assertEqual(self.cli("--keep-going", recovery=True, failures=failures), 1)
        self.assertIn("screen 生产构建", self.started)


if __name__ == "__main__":
    unittest.main()
