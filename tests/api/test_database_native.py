"""仅在明确指定的隔离空库运行真实回环 HTTP。所有业务及身份均为虚构样例。"""
import json
import os
import secrets
import struct
import threading
import unittest
import zlib
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services/api"))
import server
from check_business_restore import check_records, schema
from database import Connection, IntegrityError, OperationalError, connect, session, settings
from domain import Problem
from identity import AccountDirectory, create_account, test_business, test_photo_access
from modules.defects import photos as defect_photos
from restore_support import Mismatch


def png(size=None):
    image = test_photo_access.pixel(86)
    if size is None:
        return image
    # 加入有效的说明块，固定虚构图片的字节数。
    data = b"Sample\0".ljust(size - len(image) - 12, b"x")
    chunk = b"tEXt" + data
    return image[:-12] + struct.pack(">I", len(data)) + chunk + struct.pack(">I", zlib.crc32(chunk)) + image[-12:]


def submit(task, photos):
    return dict(action="submit", note="虚构填报", version=task["version"], taskRevision=task["taskRevision"],
                answers=test_business.answers(task["inspectionItems"], False), photos=photos)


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
        if self.directory:
            self.assertNotEqual(settings().location, self.directory.location)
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

    def defect_review(self):
        path = "/stations/S1/defects"
        item = self.request("operator", path, dict(deviceId="S1-D1", categoryId="INV-COMM",
                                                    description="虚构消缺附图", discoveredAt="2024-02-29T08:30"))
        path += "/" + item["id"]
        for action in ("progress", "submit", "return", "submit", "archive"):
            body = dict(action=action, version=item["version"], note="虚构消缺办理")
            review = action in ("return", "archive")
            if not review:
                body["photos"] = [test_photo_access.photo(png(128))]
            item = self.request("reviewer" if review else "operator", path + "/actions", body)
        self.assertEqual(item["status"], "archived")
        ref = item["history"][-2]["photos"][0]
        self.assert_image_bytes(path + "/photos/" + ref["id"], png(128))
        with session(settings(), self.mode) as db:
            defect_photos.check_restore(db)
            defect_photos.require_available(db, "S1", item["id"])

    def check_native_contract(self):
        with self.assertRaises(Problem) as failure, session(settings(), self.mode, prepare=True, fresh=True):
            self.fail("首次初始化不得覆盖已有数据库")
        self.assertEqual(failure.exception.status, 400)
        with session(settings(), self.mode) as db:
            self.assertTrue(db.in_transaction)
            self.assertTrue({"pc_storage", "tasks", "production_tasks"} <= db.tables())
            tables, rows = check_records(db, self.directory is not None)
            self.assertEqual(tables, len(db.tables()) - 1)
            self.assertGreater(rows, 0)
            self.assertEqual(tuple(db.columns("tasks")), ("station", "id", "data"))
            for table in ("imagery_files", "imagery_steps", "training_photos"):
                self.assertIsNone(db.foreign_check(table).fetchone())
            with self.assertRaises(OperationalError):
                db.begin_write()
            with self.assertRaises(OperationalError):
                db.execute("UPDATE plans SET kwh=0")
        with session(settings(), self.mode, write=True) as db:
            db.begin_write()
            self.assertTrue(db.in_transaction)
            with self.assertRaises(IntegrityError):
                db.execute("INSERT INTO plans VALUES(?,?,?)", ("S1", "2026-11", 1))
            db.rollback()
            self.assertFalse(db.in_transaction)
            db.begin_write()
            self.assertTrue(db.in_transaction)
            db.execute("INSERT INTO organization_departments VALUES('S1',1,'[]')")
            with self.assertRaises(IntegrityError):
                db.execute("UPDATE organization_state SET version=2 WHERE station='S1'")
            db.rollback()

        # 月检登记与原件必须双向对应，两类失败均保留原样例。
        query = "SELECT * FROM checklists_project_months ORDER BY projectId,month"
        with session(settings(), self.mode) as db:
            before = db.execute(query).fetchall()
        self.assertTrue(before)
        for sql, params in (("INSERT INTO checklists_project_months VALUES(?,?,?,?)",
                             ("fictional", "2026-11", "S1", "fictional")),
                            ("DELETE FROM checklists_project_months WHERE projectId=? AND month=?", before[0][:2])):
            with self.assertRaises(Problem) as failure, session(settings(), self.mode, write=True) as db:
                self.assertEqual(db.execute(sql, params).rowcount, 1)
            self.assertEqual(failure.exception.status, 409)
            with session(settings(), self.mode) as db:
                self.assertEqual(db.execute(query).fetchall(), before)

    def check_savepoint_end(self):
        # 回退子操作后不再写入，连接内及独立读者都应看到外层事务的最终结果。
        read = "SELECT kwh FROM plans WHERE station='S1' AND month='2026-11'"
        change = "UPDATE plans SET kwh=kwh+1 WHERE station='S1' AND month='2026-11'"
        with session(settings(), self.mode, write=True) as db:
            initial = db.execute(read).fetchone()[0]
            for end, expected in ((db.rollback, initial), (db.commit, initial + 1)):
                db.execute(change)
                db.execute("SAVEPOINT plan_change")
                db.execute(change)
                db.execute("ROLLBACK TO plan_change")
                db.execute("RELEASE plan_change")
                end()
                self.assertEqual(db.execute(read).fetchone()[0], expected)
                with session(settings(), self.mode) as separate:
                    self.assertEqual(separate.execute(read).fetchone()[0], expected)
            db.execute("UPDATE plans SET kwh=? WHERE station='S1' AND month='2026-11'", (initial,))

    def check_disabled_constraint(self):
        # 仅在本轮新建的空库跑完业务并关服后操作，行数据本身仍完整。
        with session(settings(), self.mode, prepare=True) as db:
            if db.mysql:
                table, key = db._query("""SELECT TABLE_NAME,CONSTRAINT_NAME
                    FROM information_schema.TABLE_CONSTRAINTS
                    WHERE TABLE_SCHEMA=DATABASE() AND CONSTRAINT_TYPE='CHECK' ORDER BY TABLE_NAME""").fetchone()
                change = f"ALTER TABLE `{table}` ALTER CHECK `{key}` {{}}"
                off, on = "NOT ENFORCED", "ENFORCED"
            else:
                table, key = db._query("""SELECT TABLE_NAME,CONSTRAINT_NAME FROM ALL_CONSTRAINTS
                    WHERE OWNER=? AND CONSTRAINT_TYPE='R' ORDER BY TABLE_NAME""", (db.config.name,)).fetchone()
                change = f'ALTER TABLE "{table}" {{}} CONSTRAINT "{key}"'
                off, on = "DISABLE", "ENABLE"
            for identifier in (table, key):
                self.assertRegex(identifier, r"^[A-Za-z0-9_$]+$")
            before = schema(db)
            db._query(change.format(off))
            try:
                with self.assertRaisesRegex(Mismatch, "未启用的约束"):
                    schema(db)
            finally:
                db._query(change.format(on))
            self.assertEqual(schema(db), before)

    def test_round_trip(self):
        url = "/stations/S1/"
        picture = png(420 * 1024)
        with self.api() as service:
            self.check_native_contract()
            if self.directory:
                self.request(None, url + "tasks", status=401)
                self.request("manager", url + "tasks", status=403)
                self.assertEqual(len(AccountDirectory(self.directory).list()), 3)
            self.request("operator", "/stations/S2/tasks", status=403)
            for suffix in ("production/tasks?q=1", "production/plans", "standards/plans", "assets",
                           "assets/register", "defects?month=2026-11", "knowledge?month=2026-11",
                           "terminals", "training/records", "tickets", "checklists/categories",
                           "checklists/reports", "safety", "equipment/events", "sites", "organization",
                           "permit-drills", "aerial", "exchange", "imagery", "assessments", "reports/annual"):
                with self.subTest(resource=suffix):
                    self.request("operator", url + suffix)
            terminals = self.request("operator", url + "terminals")
            self.assertTrue(terminals)
            enabled = self.request("operator", url + "terminals?code=s1-pad&status=enabled&taskType=inspection")
            self.assertEqual([t["code"] for t in enabled], ["S1-PAD-01"])
            self.assertEqual(self.request("operator", url + "terminals?name=%25"), [])
            tickets = self.request("operator", url + "tickets?month=2026-11&type=work")
            self.assertTrue(tickets)
            self.assertEqual(self.request("operator", url + "tickets?number=" + tickets[0]["id"].lower()),
                             [tickets[0]])
            self.assertEqual(self.request("operator", url + "tickets?q=%25"), [])
            period = "year=2026&startMonth=11&endMonth=11&status=all"
            grid = self.request("operator", url + "reports/grid?" + period)
            details = self.request("operator", url + "reports/grid/reconciliation?" + period
                                   + "&snapshot=" + grid["snapshot"])
            self.assertEqual(details["gridSnapshot"], grid["snapshot"])
            attachments = url + "assets/register/S1-D1/attachments"
            item = self.request("operator", attachments, dict(test_photo_access.photo(picture),
                                registerVersion=1, version=0, requestId=secrets.token_hex(16)))
            original = attachments + "/" + item["id"]
            with self.assertRaises(IntegrityError), session(settings(), self.mode, write=True) as db:
                db.execute("UPDATE assets_register_attachments SET registerVersion=99 WHERE id=?", (item["id"],))
            self.request("reviewer", original.replace("S1-D1", "S1-D2"), status=404)
            self.request("operator", original.replace("/S1/", "/S2/"), status=403)
            first = self.request("operator", url + "tasks", dict(planId="S1-P2", planVersion=1))
            path = url + "tasks/" + first["id"] + "/actions"
            body = submit(first, photos=[test_photo_access.photo(picture)])
            self.request("reviewer", path, body, 403)
            self.request("operator", path, dict(body, taskRevision="0"*64), 409)
            sent = self.request("operator", path, body)
            ref, = sent["photos"]
            image = test_photo_access.photo_path(sent, ref)
            self.assert_image_bytes(image, picture)
            back = self.request("reviewer", path, dict(action="return", note="虚构退回", version=2,
                                                       taskRevision=sent["taskRevision"]))
            revised = self.request("operator", path, submit(back, photos=[dict(id=ref["id"]), test_photo_access.photo(png())]))
            self.request("reviewer", path, dict(action="archive", version=2), 409)
            archived = self.request("reviewer", path, dict(action="archive", version=4,
                                                           taskRevision=revised["taskRevision"]))
            self.assert_views([archived])
            month = self.request("operator", url + "energy?month=2026-11&includeGeneration=1")
            self.assertEqual(len(month["days"]), 30)
            self.assertEqual(month["actualKwh"], sum(d["kwh"] for d in month["days"]))

            def revise(target):
                port, headers, number = target
                with closing(HTTPConnection("127.0.0.1", port, timeout=10)) as client:
                    data = json.dumps(dict(kwh=number, version=1, reason="虚构修订")).encode()
                    client.request("PUT", "/api/stations/S1/energy/2026-11-01", data, headers)
                    response = client.getresponse()
                    response.read()
                    return response.status

            # 独立实例不共享进程内写锁，两个事务仍须恰好一个成功。
            first_writer = self.port, self.headers["operator"], 10
            with self.api(), ThreadPoolExecutor(2) as pool:
                second_writer = self.port, self.headers["operator"], 20
                self.assertEqual(sorted(pool.map(revise, [first_writer, second_writer])), [200, 409])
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
            self.assertEqual(self.request("reviewer", attachments)["items"], [item])
            self.assert_image_bytes(original, picture)
            after = self.request("operator", url + "energy?month=2026-11")
            day = after["days"][0]
            self.assertEqual(day["version"], 2)
            self.assertIn(day["kwh"], (10, 20))
            self.assertEqual(after["actualKwh"], month["actualKwh"] - month["days"][0]["kwh"] + day["kwh"])
            with session(settings(), self.mode) as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM activity_records").fetchone()[0], 7)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM evidence_photos").fetchone()[0], 2)
            self.defect_review()
            if self.directory:
                directory = AccountDirectory(self.directory)
                actor = next(a for a in directory.list() if a["role"] == "operator")
                directory.update(actor["actorId"], 1, enabled=False)
                self.request("operator", url + "tasks", status=401)
        with self.assertRaises(Problem), session(settings(), "identity"):
            self.fail("不得混用业务和账号库")
        self.check_savepoint_end()
        self.check_disabled_constraint()
