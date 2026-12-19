"""Exercise the admin client against the local API with disposable, fictitious data."""
import json
import os
import re
import secrets
import subprocess
import sys
import threading
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

ADMIN = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ADMIN.parents[1] / "services" / "api"))

from identity import create_account
from server import create_server
from modules.evidence.test_evidence import png, upload


@contextmanager
def api(path, accounts=None):
    with create_server(path, accounts_path=accounts) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/api"
        finally:
            server.shutdown()
            thread.join()


def run_file(name, env, users=None):
    # 不用 --test 包装文件。空文件能被当作一个成功的测试，直接执行时则没有测试摘要。
    result = subprocess.run(
        ["node", "--import", "tsx", "--test-reporter=tap", f"tests/{name}.integration.ts"],
        cwd=ADMIN, env=env, input=json.dumps(users).encode() if users else b"",
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    output = result.stdout.decode("utf-8", errors="replace")
    for pair in users or ():
        for value in pair:
            output = output.replace(value, "[已隐藏]")
    print(output, end="", flush=True)
    if result.returncode:
        return result.returncode
    counts = re.findall(r"(?m)^(?:#|ℹ) tests (\d+)$", output)
    passed = re.findall(r"(?m)^(?:#|ℹ) pass (\d+)$", output)
    if len(counts) != 1 or passed != counts or int(counts[0]) == 0:
        print(f"{name} 联调未执行全部测试或缺少测试结果。", file=sys.stderr)
        return 1
    return 0


def run():
    with TemporaryDirectory(prefix="power-admin-test-") as folder:
        root = Path(folder)
        env = {k: v for k, v in os.environ.items() if not k.startswith("POWER_CLOUD_TEST_")}
        with api(root / "demo.sqlite") as demo:
            public = dict(env, NEXT_PUBLIC_API_BASE=demo, NEXT_PUBLIC_IDENTITY_MODE="demo",
                          POWER_CLOUD_TEST_SERVER=demo)
            status = run_file("api", public)
            if status:
                return status
            samples = [upload(png(pixels=bytes((0, 12, 64, n))))["dataUrl"] for n in range(4)]
            status = run_file("survey", dict(public, POWER_CLOUD_TEST_IMAGES=json.dumps(samples)))
            if status:
                return status
        # 两份演示用例通过后才创建临时身份，仅由账号用例从标准输入读取。
        accounts = root / "accounts.sqlite"
        users = [(secrets.token_hex(12), secrets.token_urlsafe(24)) for _ in range(2)]
        for name, password in users:
            create_account(accounts, name, password, "operator", ["S1"])
        with api(root / "local.sqlite", accounts) as local:
            return run_file("account-drills", dict(env, POWER_CLOUD_TEST_LOCAL_SERVER=local), users)


if __name__ == "__main__":
    sys.exit(run())
