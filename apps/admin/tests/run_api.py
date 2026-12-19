"""Exercise the admin client against the local API with disposable, fictitious data."""
import json
import os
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


def run():
    with TemporaryDirectory(prefix="power-admin-test-") as folder:
        root = Path(folder)
        accounts = root / "accounts.sqlite"
        users = [(secrets.token_hex(12), secrets.token_urlsafe(24)) for _ in range(2)]
        for name, password in users:
            create_account(accounts, name, password, "operator", ["S1"])
        with api(root / "demo.sqlite") as demo, api(root / "local.sqlite", accounts) as local:
            samples = [upload(png(pixels=bytes((0, 12, 64, n))))["dataUrl"] for n in range(4)]
            env = dict(os.environ, NEXT_PUBLIC_API_BASE=demo, POWER_CLOUD_TEST_SERVER=demo,
                       NEXT_PUBLIC_IDENTITY_MODE="demo", POWER_CLOUD_TEST_IMAGES=json.dumps(samples),
                       POWER_CLOUD_TEST_LOCAL_SERVER=local, POWER_CLOUD_TEST_LOGINS=json.dumps(users))
            return subprocess.run(
                ["node", "--import", "tsx", "--test", "tests/api.integration.ts",
                 "tests/survey.integration.ts", "tests/account-drills.integration.ts"],
                cwd=ADMIN, env=env, check=False,
            ).returncode


if __name__ == "__main__":
    sys.exit(run())
