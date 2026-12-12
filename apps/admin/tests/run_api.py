"""Exercise the admin client against the local API with disposable, fictitious data."""
import os
import sqlite3
import subprocess
import sys
import threading
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

ADMIN = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ADMIN.parents[1] / "services" / "api"))

from server import Handler, REGISTRY, ThreadingHTTPServer, initialize


def run():
    with TemporaryDirectory(dir=ADMIN) as folder:
        database = Path(folder) / "demo.sqlite"
        with closing(sqlite3.connect(database)) as db, db:
            db.row_factory = sqlite3.Row
            initialize(db)
            for module in REGISTRY.values():
                module.initialize(db)
        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            server.db_path = database
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                base = f"http://127.0.0.1:{server.server_port}/api"
                env = dict(os.environ, NEXT_PUBLIC_API_BASE=base, POWER_CLOUD_TEST_SERVER=base)
                return subprocess.run(
                    ["node", "--import", "tsx", "--test", "tests/api.integration.ts"],
                    cwd=ADMIN, env=env, check=False,
                ).returncode
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    sys.exit(run())
