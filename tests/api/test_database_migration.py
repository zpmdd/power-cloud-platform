"""在两个空目标库演练虚构 SQLite 双库副本迁移及切回原副本。"""
import os
import secrets
import sys
import tempfile
import threading
import unittest
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "services/api"), str(ROOT)]
import server
from database import session, settings
from domain import Problem
from identity import create_account, test_business, test_photo_access
from modules.evidence.test_evidence import png, upload
from restore_support import Mismatch
from scripts.database.migrate import migrate
from test_task_revision import actions, submit


@unittest.skipUnless(os.getenv("POWER_TEST_MIGRATION") == "1", "仅供独立空库迁移演练")
class MigrationTest(unittest.TestCase):
    request = test_business.BusinessTest.request
    assert_image_bytes = test_photo_access.PhotoAccessTest.assert_image_bytes

    @contextmanager
    def api(self, path, directory):
        with server.create_server(path, accounts_path=directory) as service:
            service.RequestHandlerClass = test_business.QuietHandler
            self.port = service.server_port
            worker = threading.Thread(target=service.serve_forever, kwargs={"poll_interval": .02})
            worker.start()
            try:
                self.headers = {}
                for role, actor in self.users.items():
                    token = self.request(None, "/login", actor)["token"]
                    self.headers[role] = {"Authorization": "Bearer " + token}
                yield
            finally:
                service.shutdown()
                worker.join()

    def test_account_and_business_copies(self):
        with tempfile.TemporaryDirectory() as temp:
            accounts = Path(temp) / "identity.sqlite"
            business = Path(temp) / "business.sqlite"
            self.users = {}
            for role in ("operator", "reviewer"):
                info = dict(username=secrets.token_hex(16), password=secrets.token_urlsafe(30))
                create_account(accounts, **info, role=role, stations=["S1"])
                self.users[role] = info

            def fingerprints():
                return [sha256(p.read_bytes()).digest() for p in (accounts, business)]

            with self.api(business, accounts):
                first = self.request("operator", test_business.TASKS, dict(planId="S1-P1", planVersion=1))
                content = png(130 * 1024)
                sent = self.request("operator", actions(first), submit(first, photos=[upload(content)]))
                image = test_photo_access.photo_path(sent, sent["photos"][0])
                other = self.request("operator", test_business.TASKS, dict(planId="S1-P2"))

            original = fingerprints()
            with self.assertRaises(Mismatch):
                migrate(business, "demo")
            self.assertEqual(migrate(accounts, "identity"), (3, 6))
            tables, count = migrate(business, "business")
            self.assertGreater(tables, 0)
            self.assertGreater(count, 0)
            with self.assertRaises(Problem):
                migrate(business, "business")
            self.assertEqual(fingerprints(), original)
            with self.api(settings(), settings(True)):
                self.assertEqual(self.request("reviewer", test_business.TASKS), [other, sent])
                self.assert_image_bytes(image, content)
                result = self.request("reviewer", actions(sent), dict(action="archive", version=2,
                                                                       taskRevision=sent["taskRevision"]))
                self.assertEqual(result["status"], "archived")
                with session(settings(), "business") as db:
                    self.assertEqual([r[0] for r in db.execute("SELECT id FROM activity_records ORDER BY id")],
                                     [1, 2, 3, 4])
            self.assertEqual(fingerprints(), original)
            # 明确切回独立文件。目标上的新归档不可悄悄写回旧副本。
            with self.api(business, accounts):
                self.assertEqual(self.request("reviewer", test_business.TASKS), [other, sent])
                self.assert_image_bytes(image, content)
