"""在本地 Git 提交的临时快照中验证电力云平台。"""
import argparse
import os
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "scripts/database"))
from isolated import mysql

SUITES = ("services/api", "modules", "tests/api", "scripts/dev")
OPTIONAL_SUITES = (("scripts/verify", "test_verify.py"), ("scripts/recovery", "test_recover.py"))
APPS = ("admin", "pad", "screen")
NATIVE_ENTRIES = ("services/api/server.py", "services/api/database/config.py", "services/api/testkit.py",
                  "scripts/database/isolated.py")


def options():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("commit", nargs="?", default="HEAD", help="本地提交号或版本引用，默认 HEAD")
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument("--backend-only", "--server-only", action="store_true", help="仅 Python 测试")
    choice.add_argument("--frontend-only", action="store_true", help="仅三端检查、测试和生产构建")
    parser.add_argument("--offline", action="store_true", help="npm 仅使用本机缓存，缺包时安装失败")
    parser.add_argument("--keep-going", action="store_true", help="失败后继续独立步骤，最后汇总通过、失败和跳过项")
    parser.add_argument("-v", "--verbose", action="store_true", help="也打印成功步骤的全部输出")
    return parser.parse_args()


def environment(work):
    # 不向快照传入开发服务地址、身份模式、用户配置或其他业务环境变量。
    home, temp = work / "home", work / "tmp"
    home.mkdir()
    temp.mkdir()
    return dict(PATH=os.environ["PATH"], HOME=str(home), TMPDIR=str(temp), LANG="en_US.UTF-8",
                PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1", PYTHONNOUSERSITE="1",
                CI="true", NO_COLOR="1", NEXT_TELEMETRY_DISABLED="1",
                GIT_NO_LAZY_FETCH="1", GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0")


def snapshot(work, args, env, announce=print):
    git = ["git", "--no-replace-objects", "-C", str(ROOT)]
    revision = subprocess.run(git + ["rev-parse", "--verify", "--quiet", "--end-of-options",
                                    args.commit + "^{commit}"], env=env, text=True, stdout=subprocess.PIPE)
    sha = revision.stdout.strip()
    if revision.returncode or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", sha):
        raise RuntimeError("找不到指定的本地提交，请检查提交号或引用")
    announce(f"电力云平台 · 验证提交 {sha}", flush=True)
    # 过渡版本已有隔离器，但部分测试仍会自建文件库。所有模式都检查同一棵树。
    legacy = subprocess.run(git + ["grep", "-qE", "^[[:space:]]*(from|import)[[:space:]]+sqlite3([.,[:space:]]|$)",
                                   sha, "--", "*.py"], env=env)
    if legacy.returncode != 1:
        raise RuntimeError("无法确认原生双库版本，请选择已完成 MySQL 和达梦切换的提交")
    paths = [".gitignore", "services/api", "modules", "scripts/database"]
    if not args.frontend_only:
        paths.extend(["tests/api", "scripts/dev"])
        for suite, test_name in OPTIONAL_SUITES:
            if subprocess.check_output(git + ["ls-tree", "--name-only", sha, "--",
                                              f"{suite}/{test_name}"], env=env):
                paths.append(suite)
    if not args.backend_only:
        paths.extend(f"apps/{app}" for app in APPS)
    archive = work / "source.tar"
    subprocess.run(git + ["archive", "--format=tar", "--output", str(archive), sha, "--", *paths],
                   env=env, check=True)
    source = work / "source"
    source.mkdir()
    with tarfile.open(archive, "r:") as bundle:
        for entry in bundle:
            if entry.isdir():
                continue
            path = Path(entry.name)
            if (not entry.isfile() or path.is_absolute() or ".." in path.parts
                    or set(path.parts) & {".secrets", "node_modules", ".next", ".git"}
                    or path.name == ".npmrc" or path.name.startswith(".env")
                    or path.suffix.lower().startswith(".sql")
                    or path.suffix.lower() in {".db", ".dump", ".pem", ".key"}):
                raise RuntimeError(f"快照含不支持的文件 {path}")
            target = source / path
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.extractfile(entry) as data, target.open("xb") as dest:
                shutil.copyfileobj(data, dest)
            if entry.mode & 0o111:
                target.chmod(0o755)
    if not all((source / entry).is_file() for entry in NATIVE_ENTRIES):
        raise RuntimeError("快照缺少原生双库服务或隔离测试入口")
    return source, sha


def run(label, command, cwd, env, verbose, *, unittest=False):
    print(f"→ {label}", flush=True)
    started = time.monotonic()
    with subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, errors="replace", start_new_session=True) as process:
        try:
            output = process.communicate()[0]
        except KeyboardInterrupt:
            # 只通知该步骤新建的进程组，不按端口或进程名清理。
            try:
                os.killpg(process.pid, signal.SIGINT)
                process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            raise
    if process.returncode:
        if unittest and not verbose:
            # 省略失败详情之前的大量成功用例和 HTTP 访问记录，保留所有失败栈。
            failure = re.search(r"(?m)^={5,}\n(?:ERROR|FAIL):", output)
            if failure:
                output = output[failure.start():]
        print(output, file=sys.stderr, end="")
        raise RuntimeError(f"{label} 失败（退出码 {process.returncode}） · {' '.join(command)}")
    if verbose:
        print(output, end="")
    summaries = re.findall(r"(?m)^Ran (\d+) tests? in |^(?:#|ℹ) tests (\d+)|^\s*Tests\s+(\d+) passed", output)
    counts = [int(next(filter(None, group))) for group in summaries]
    # unittest 的 Ran 总数包含未提供独立真库时跳过的联调测试。
    skipped = sum(map(int, re.findall(r"(?m)^OK \(skipped=(\d+)\)$", output))) if unittest else 0
    expects_tests = unittest or command in (["npm", "test"], ["npm", "run", "test:api"])
    if 0 in counts or (expects_tests and sum(counts) <= skipped):
        raise RuntimeError(f"{label} 未发现测试或缺少测试结果")
    details = f" · {sum(counts) - skipped} 项测试" if counts else ""
    if skipped:
        details += f" · 另跳过 {skipped} 项测试"
    print(f"  通过{details} · {time.monotonic() - started:.1f} 秒", flush=True)


class Checks:
    def __init__(self, args):
        self.args = args
        self.passed = []
        self.failed = []
        self.skipped = []

    def step(self, label, action, *, requires=None):
        if requires and requires not in self.passed:
            self.skipped.append(f"{label}（{requires}未通过）")
            return
        try:
            result = action()
        except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
            if not self.args.keep_going:
                raise
            self.failed.append(label)
            print(f"验证失败 · {exc}", file=sys.stderr, flush=True)
            return
        self.passed.append(label)
        return result

    def command(self, label, command, cwd, env, *, requires=None, unittest=False):
        self.step(label, lambda: run(label, command, cwd, env, self.args.verbose, unittest=unittest),
                  requires=requires)

    def report(self):
        print("\n验证汇总（按步骤）")
        for status, items in (("通过", self.passed), ("失败", self.failed), ("跳过", self.skipped)):
            print(f"{status} {len(items)} 项")
            for item in items:
                print(f"  - {item}")


def backend(source, env, checks):
    test_env = dict(env, PYTHONPATH=os.pathsep.join(("services/api", ".")))
    suites = SUITES + tuple(path for path, name in OPTIONAL_SUITES if (source / path / name).is_file())
    for suite in suites:
        checks.command(suite, [sys.executable, "-B", "-m", "unittest", "discover", "-s", suite, "-v"],
                       source, test_env, unittest=True)


def install_environment(source, env):
    version = subprocess.check_output(["node", "--version"], cwd=source, env=env, text=True).strip()
    match = re.match(r"v(\d+)\.(\d+)\.", version)
    if not match or tuple(map(int, match.groups())) < (22, 13):
        raise RuntimeError(f"当前 Node.js {version}，三端验证需要 22.13.0 及以上版本")
    cache = Path(os.getenv("npm_config_cache") or os.getenv("NPM_CONFIG_CACHE")
                 or Path.home() / ".npm").expanduser().resolve()
    if cache == ROOT or ROOT in cache.parents:
        raise RuntimeError("请将 npm_config_cache 指向仓库外的缓存目录")
    return dict(env, npm_config_cache=str(cache), npm_config_logs_dir=env["TMPDIR"])


def declares_notices(app, cwd):
    # 从源码判断旧提交是否定义了声明，不能用产物是否存在决定要不要检查。
    if app == "pad":
        if (cwd / "public/THIRD-PARTY-NOTICES.txt").is_file():
            return True
        markers = (b"THIRD-PARTY-NOTICES.txt",)
    else:
        markers = (b"licenses.txt", b"runtime-notices")
    for path in (cwd / "README.md", cwd / "index.html", cwd / "package.json", *cwd.glob("vite.config.*")):
        if path.is_file():
            content = path.read_bytes()
            if any(marker in content for marker in markers):
                return True
    return False


def frontend(source, env, checks, database):
    if checks.args.offline:
        env = dict(env, npm_config_offline="true")
    setup = "前端运行环境"
    install_env = checks.step(setup, lambda: install_environment(source, env))
    install = ["npm", "ci", "--offline" if checks.args.offline else "--prefer-offline", "--no-audit", "--no-fund"]
    for app in APPS:
        cwd = source / "apps" / app
        check_notices = app in ("pad", "screen") and declares_notices(app, cwd)
        dependencies = f"{app} 安装锁定依赖"
        checks.command(dependencies, install, cwd, install_env, requires=setup)

        def check(name, command, *, requires=dependencies, api=False):
            step_env = dict(env, **database) if api else env
            checks.command(f"{app} {name}", command, cwd, step_env, requires=requires)

        if app == "admin":
            check("Biome", ["node_modules/.bin/biome", "check", "src", "tests"])
            check("TypeScript", ["node_modules/.bin/tsc", "--noEmit", "--incremental", "false"])
            check("API 联调", ["npm", "run", "test:api"], api=True)
        check("自动化测试", ["npm", "test"], api=app == "pad")
        if app == "screen":
            check("API 联调", [sys.executable, "-B", str(HERE / "screen.py")], api=True)
        check("生产构建", ["npm", "run", "build"])
        if app == "admin" and (cwd / "scripts/check-licenses.mjs").is_file():
            check("依赖声明与构建字体", ["node", "scripts/check-licenses.mjs", "--media"],
                  requires="admin 生产构建")
        if check_notices:
            check("第三方许可", [sys.executable, "-B", str(HERE / "notices.py"), app],
                  requires=f"{app} 生产构建")


def interrupted(signum, frame):
    raise KeyboardInterrupt


def main():
    args = options()
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGHUP, interrupted)
    try:
        # macOS 的 tsx 会在 TMPDIR 下创建 Unix 套接字。保留系统短路径，避免展开链接后超长。
        temp = Path(tempfile.gettempdir()).absolute()
        if temp.resolve() == ROOT or ROOT in temp.resolve().parents:
            raise RuntimeError("请将 TMPDIR 指向仓库外的临时目录")
        with tempfile.TemporaryDirectory(prefix="pcv-", dir=temp) as folder:
            work = Path(folder)
            env = environment(work)
            source, sha = snapshot(work, args, env)
            checks = Checks(args)
            with mysql() as database:
                if not args.frontend_only:
                    backend(source, dict(env, **database), checks)
                if not args.backend_only:
                    frontend(source, env, checks, database)
        if args.keep_going:
            checks.report()
        if checks.failed or checks.skipped:
            return 1
        print(f"所选验证全部通过 · {sha}")
        return 0
    except KeyboardInterrupt:
        print("验证已中断", file=sys.stderr)
        return 130
    except (OSError, ImportError, RuntimeError, subprocess.SubprocessError, tarfile.TarError) as exc:
        print(f"验证失败 · {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
