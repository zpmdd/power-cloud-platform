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
SUITES = ("services/api", "modules", "tests/api", "scripts/dev")
APPS = ("admin", "pad", "screen")


def options():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("commit", nargs="?", default="HEAD", help="本地提交号或版本引用，默认 HEAD")
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument("--backend-only", "--server-only", action="store_true", help="仅 Python 测试")
    choice.add_argument("--frontend-only", action="store_true", help="仅三端检查、测试和生产构建")
    parser.add_argument("--offline", action="store_true", help="npm 仅使用本机缓存，缺包即退出")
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


def snapshot(work, args, env):
    git = ["git", "--no-replace-objects", "-C", str(ROOT)]
    revision = subprocess.run(git + ["rev-parse", "--verify", "--quiet", "--end-of-options",
                                    args.commit + "^{commit}"], env=env, text=True, stdout=subprocess.PIPE)
    sha = revision.stdout.strip()
    if revision.returncode or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", sha):
        raise RuntimeError("找不到指定的本地提交，请检查提交号或引用")
    print(f"电力云平台 · 验证提交 {sha}", flush=True)
    paths = [".gitignore", "services/api", "modules"]
    if not args.frontend_only:
        paths.extend(["tests/api", "scripts/dev"])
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
                    or path.suffix in {".sqlite", ".sqlite3", ".db", ".pem", ".key"}):
                raise RuntimeError(f"快照含不支持的文件 {path}")
            target = source / path
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.extractfile(entry) as data, target.open("xb") as dest:
                shutil.copyfileobj(data, dest)
            if entry.mode & 0o111:
                target.chmod(0o755)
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
    summary = re.search(r"(?m)^Ran (\d+) tests? in |^(?:#|ℹ) tests (\d+)|^\s*Tests\s+(\d+) passed", output)
    count = next(filter(None, summary.groups())) if summary else None
    if count == "0" or (unittest and count is None):
        raise RuntimeError(f"{label} 未发现测试或缺少测试结果")
    details = f" · {count} 项测试" if count else ""
    print(f"  通过{details} · {time.monotonic() - started:.1f} 秒", flush=True)


def backend(source, env, args):
    test_env = dict(env, PYTHONPATH=os.pathsep.join(("services/api", ".")))
    for suite in SUITES:
        run(suite, [sys.executable, "-B", "-m", "unittest", "discover", "-s", suite, "-v"],
            source, test_env, args.verbose, unittest=True)


def frontend(source, env, args):
    version = subprocess.check_output(["node", "--version"], cwd=source, env=env, text=True).strip()
    match = re.match(r"v(\d+)\.(\d+)\.", version)
    if not match or tuple(map(int, match.groups())) < (22, 12):
        raise RuntimeError(f"当前 Node.js {version}，三端验证需要 22.12 及以上版本")
    cache = Path(os.getenv("npm_config_cache") or os.getenv("NPM_CONFIG_CACHE")
                 or Path.home() / ".npm").expanduser().resolve()
    if cache == ROOT or ROOT in cache.parents:
        raise RuntimeError("请将 npm_config_cache 指向仓库外的缓存目录")
    if args.offline:
        env = dict(env, npm_config_offline="true")
    install_env = dict(env, npm_config_cache=str(cache), npm_config_logs_dir=env["TMPDIR"])
    install = ["npm", "ci", "--offline" if args.offline else "--prefer-offline", "--no-audit", "--no-fund"]
    for app in APPS:
        cwd = source / "apps" / app
        run(f"{app} 安装锁定依赖", install, cwd, install_env, args.verbose)
        if app == "admin":
            run("admin Biome", ["node_modules/.bin/biome", "check", "src", "tests"], cwd, env, args.verbose)
            run("admin TypeScript", ["node_modules/.bin/tsc", "--noEmit", "--incremental", "false"],
                cwd, env, args.verbose)
            run("admin API 联调", ["npm", "run", "test:api"], cwd, env, args.verbose)
        run(f"{app} 自动化测试", ["npm", "test"], cwd, env, args.verbose)
        if app == "screen":
            run("screen API 联调", [sys.executable, "-B", str(HERE / "screen.py")], cwd, env, args.verbose)
        run(f"{app} 生产构建", ["npm", "run", "build"], cwd, env, args.verbose)
        if app == "admin" and (cwd / "scripts/check-licenses.mjs").is_file():
            run("admin 依赖声明与构建字体", ["node", "scripts/check-licenses.mjs", "--media"],
                cwd, env, args.verbose)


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
            if not args.frontend_only:
                backend(source, env, args)
            if not args.backend_only:
                frontend(source, env, args)
        print(f"所选验证全部通过 · {sha}")
        return 0
    except KeyboardInterrupt:
        print("验证已中断", file=sys.stderr)
        return 130
    except (OSError, RuntimeError, subprocess.SubprocessError, tarfile.TarError) as exc:
        print(f"验证失败 · {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
