"""仅在明确指定的隔离空库运行真实回环 HTTP。所有业务及身份均为虚构样例。"""
import os
import secrets
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services/api"))
import server
from database import Connection, session, settings
from database.config import connect
from domain import Problem
from identity import AccountDirectory, create_account, test_business, test_photo_access
from modules.evidence.test_evidence import png, upload
from test_task_revision import actions, submit


@unittest.skipUnless(os.getenv("POWER_TEST_DATABASE") in ("demo", "business"), "需两套独立空库")
class NativeTest(unittest.TestCase):
    request = test_business.BusinessTest.request
    assert_image_bytes = test_photo_access.PhotoAccessTest.assert_image_bytes
    assert_views = test_business.BusinessTest.assert_views

    @contextmanager
    def api(self):
        with server.create_server(accounts_path=self.directory) as service:
            service.RequestHandlerClass = test_business.QuietHandler
            self.port = service.server_port
            worker = threading.Thread(target=service.serve_forever, kwargs={"poll_interval": .02})
            worker.start()
            try:
                self.headers = {}
                for role, info in self.users.items():
                    if self.directory:
                        token = self.request(None, "/login", info)["token"]
                        self.headers[role] = {"Authorization": "Bearer " + token}
                    else:
                        self.headers[role] = {"X-Demo-Role": role}
                yield service
            finally:
                service.shutdown()
                worker.join()

    def setUp(self):
        self.mode = os.environ["POWER_TEST_DATABASE"]
        self.directory = settings(True) if self.mode == "business" else None
        self.users = {}
        for config in (settings(), self.directory):
            if not config:
                continue
            raw = connect(config)
            try:
                self.assertFalse(Connection(raw, config).tables(), "专项测试只能指向空库")
            finally:
                raw.close()
        for role, site in test_business.SITES.items():
            info = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(30))
            self.users[role] = info
            if self.directory:
                create_account(self.directory, **info, role=role, stations=[site])

    def test_round_trip(self):
        url = "/stations/S1/"
        picture = png(420 * 1024)
        with self.api() as service:
            if self.directory:
                self.request(None, url + "tasks", status=401)
                self.request("manager", url + "tasks", status=403)
                self.assertEqual(len(AccountDirectory(self.directory).list()), 3)
            self.request("operator", "/stations/S2/tasks", status=403)
            first = self.request("operator", url + "tasks", dict(planId="S1-P2", planVersion=1))
            path = actions(first)
            body = submit(first, photos=[upload(picture)])
            self.request("reviewer", path, body, 403)
            self.request("operator", path, dict(body, taskRevision="0"*64), 409)
            sent = self.request("operator", path, body)
            ref, = sent["photos"]
            image = test_photo_access.photo_path(sent, ref)
            self.assert_image_bytes(image, picture)
            back = self.request("reviewer", path, dict(action="return", note="虚构退回", version=2,
                                                       taskRevision=sent["taskRevision"]))
            revised = self.request("operator", path, submit(back, photos=[dict(id=ref["id"]), upload(png())]))
            self.request("reviewer", path, dict(action="archive", version=2), 409)
            archived = self.request("reviewer", path, dict(action="archive", version=4,
                                                           taskRevision=revised["taskRevision"]))
            self.assert_views([archived])
            month = self.request("operator", url + "energy?month=2026-11&includeGeneration=1")
            self.assertEqual(len(month["days"]), 30)
            self.assertEqual(month["actualKwh"], sum(d["kwh"] for d in month["days"]))

            def revise(number):
                with server.business_transaction(service, write=True) as db:
                    from domain import revise as save
                    try:
                        save(db, "S1", "2026-11-01", "operator", dict(kwh=number, version=1, reason="虚构修订"))
                    except Problem as error:
                        return error.status
                    return 200

            with ThreadPoolExecutor(2) as pool:
                self.assertEqual(sorted(pool.map(revise, [10, 20])), [200, 409])
            with self.assertRaises(RuntimeError), server.business_transaction(service, write=True) as db:
                db.execute("UPDATE daily SET kwh=999 WHERE station=? AND day=?", ("S1", "2026-11-01"))
                db.execute("SAVEPOINT sample")
                db.execute("UPDATE daily SET kwh=888 WHERE station=? AND day=?", ("S1", "2026-11-01"))
                db.execute("ROLLBACK TO sample")
                db.execute("RELEASE sample")
                self.assertEqual(db.execute("SELECT kwh FROM daily WHERE station='S1' AND day='2026-11-01'").fetchone()[0], 999)
                raise RuntimeError("虚构回滚")

        with self.api():
            self.assert_views([archived])
            self.assert_image_bytes(image, picture)
            after = self.request("operator", url + "energy?month=2026-11")
            day = after["days"][0]
            self.assertEqual(day["version"], 2)
            self.assertIn(day["kwh"], (10, 20))
            self.assertEqual(after["actualKwh"], month["actualKwh"] - month["days"][0]["kwh"] + day["kwh"])
            with session(settings(), self.mode) as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM activity_records").fetchone()[0], 5)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM evidence_photos").fetchone()[0], 2)
            if self.directory:
                directory = AccountDirectory(self.directory)
                actor = next(a for a in directory.list() if a["role"] == "operator")
                directory.update(actor["actorId"], 1, enabled=False)
                self.request("operator", url + "tasks", status=401)
        with self.assertRaises(Problem), session(settings(), "identity"):
            self.fail("不得混用业务和账号库")
