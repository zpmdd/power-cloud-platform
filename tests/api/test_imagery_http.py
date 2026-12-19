"""在临时回环服务中联验手工影像、并发复核建单、下载、站内操作与离线恢复。"""
from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection
import shutil
import sqlite3
import unittest

if __package__:
    from . import test_activity_link
else:
    import test_activity_link

from check_business_restore import compare
from modules.imagery.test_imagery import batch, register, step, submit
from restore_support import Mismatch


class ImageryHTTPTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()
        self.api.actors = {"operator": None, "reviewer": None}

    def original(self, path, reference):
        api = self.api
        url = f"/api/stations/S1/{path}/photos/" + reference["id"]
        with closing(HTTPConnection("127.0.0.1", api.port, timeout=10)) as client:
            client.request("GET", url, headers=api.headers["reviewer"])
            response = client.getresponse()
            data = response.read()
        self.assertEqual(response.status, 200)
        self.assertEqual(len(data), reference["size"])
        self.assertEqual(response.headers.get_content_type(), reference["mime"])
        self.assertEqual(response.headers["Content-Digest"], "sha-256=:" + b64encode(sha256(data).digest()).decode()+":")
        self.assertEqual(sha256(data).hexdigest(), reference["sha256"])

    def test_same_review_builds_one_defect_across_connections(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.service(demo=demo):
                original = api.send("defects/stats")["total"]
                path = submit(api.send, size=512 * 1024)
                api.send(path + "/evidence", status=404)
                api.request("operator", "/stations/S2/" + path, status=403)
                api.request("manager", "/stations/S2/" + path, status=404)
                body = step(4, "approve")
                with ThreadPoolExecutor(2) as pool:
                    results = list(pool.map(lambda _: api.send(path + "/actions", body, role="reviewer"), range(2)))
                row = results[0]
                self.assertEqual(row, results[1])
                self.assertEqual(row["status"], "approved")
                self.assertEqual(row["history"][-1]["actorId"], api.actors["reviewer"])
                api.send(path + "/actions", dict(body, requestId="another"), 409, role="reviewer")
                self.assertEqual(api.send("defects/stats")["total"], original+1)
                defect = api.send("defects/" + row["defectId"])
                self.assertEqual(defect["deviceId"], row["deviceId"])
                self.assertEqual(defect["imageryId"], row["id"])
                trace = api.send(path + "/evidence")
                self.assertEqual(trace["items"], [row])
                self.assertEqual([d["id"] for d in trace["devices"]], [defect["deviceId"]])
                self.assertEqual([t["id"] for t in trace["tasks"]], [row["taskId"]])
                api.request("manager", "/stations/S2/" + path + "/evidence", status=404)
                self.assertEqual(defect["history"][0]["role"], "reviewer")
                for index in (0, 2):
                    for kind in ("visible", "thermal"):
                        self.original(path, row["history"][index][kind])
            source = api.demo if demo else api.business
            with closing(sqlite3.connect(source)) as db:
                events = db.execute("""
                    SELECT resource,subjectId,version,role,actorId FROM activity_records
                    WHERE resource IN ('defect','imagery') ORDER BY id
                """).fetchall()
                self.assertEqual(events, [
                    ("imagery", row["id"], v, "operator", api.actors["operator"]) for v in range(1, 5)
                ] + [("imagery", row["id"], 5, "reviewer", api.actors["reviewer"]),
                     ("defect", row["defectId"], 1, "reviewer", api.actors["reviewer"])])
            copy = source.with_suffix(".copy")
            shutil.copyfile(source, copy)
            self.assertGreater(compare(source, copy)[1], 0)
            with api.service(demo=demo):
                self.assertEqual(api.send(path, role="reviewer"), row)
                self.assertEqual(api.send("defects/" + row["defectId"])["imageryId"], row["id"])
                self.assertEqual(api.send(path + "/actions", body, role="reviewer"), row)
            with closing(sqlite3.connect(source)) as db, db:
                self.assertEqual(db.execute("DELETE FROM activity_records WHERE resource='defect'").rowcount, 1)
            shutil.copyfile(source, copy)
            with self.assertRaisesRegex(Mismatch, "站内操作记录"):
                compare(source, copy)

    def test_damaged_defect_return_or_archive_blocks_reads_and_identical_restore(self):
        api = self.api
        with api.service(demo=True):
            path = submit(api.send)
            approved = api.send(path + "/actions", step(4, "approve"), role="reviewer")
            did = approved["defectId"]
            defect = "defects/" + did
            for version, action in enumerate(("start", "submit", "return", "submit", "archive"), 1):
                role = "reviewer" if action in ("return", "archive") else "operator"
                api.send(defect + "/actions", dict(version=version, action=action, note="虚构复查"), role=role)
            self.assertEqual(api.send(defect)["status"], "archived")
        healthy = api.demo.with_suffix(".baseline")
        duplicate = api.demo.with_suffix(".duplicate")
        shutil.copyfile(api.demo, healthy)
        with closing(sqlite3.connect(api.demo)) as db, db:
            deleted = db.execute("DELETE FROM activity_records WHERE resource='defect' AND subjectId=? AND version=4",
                                 (did,))
            self.assertEqual(deleted.rowcount, 1)
        shutil.copyfile(api.demo, duplicate)
        with self.assertRaisesRegex(Mismatch, "航巡消缺历史"):
            compare(duplicate, api.demo)
        # 同一张单不能同时有航巡建单和普通报缺。无版本、零版本也不能被当成无关操作。
        for version in (1, None, 0, 2):
            with self.subTest(extra=version):
                shutil.copyfile(healthy, api.demo)
                with closing(sqlite3.connect(api.demo)) as db, db:
                    added = db.execute("""
                        INSERT INTO activity_records(stationId,at,role,actorId,resource,action,subjectId,version)
                        SELECT stationId,at,role,actorId,resource,'登记缺陷',subjectId,?
                        FROM activity_records WHERE resource='defect' AND subjectId=? AND version=2""",
                        (version, did))
                    self.assertEqual(added.rowcount, 1)
                shutil.copyfile(api.demo, duplicate)
                with self.assertRaisesRegex(Mismatch, "航巡消缺历史"):
                    compare(duplicate, api.demo)
        for version in (4, 6):
            with self.subTest(version=version):
                shutil.copyfile(healthy, api.demo)
                with closing(sqlite3.connect(api.demo)) as db, db:
                    deleted = db.execute("DELETE FROM defects_history WHERE stationId='S1' AND defectId=? AND version=?",
                                         (did, version))
                    self.assertEqual(deleted.rowcount, 1)
                shutil.copyfile(api.demo, duplicate)
                with self.assertRaises(Mismatch):
                    compare(duplicate, api.demo)
                with api.service(demo=True):
                    for route in (defect, defect + "/history", "defects?status=archived", "defects/stats",
                                  "defects/stats/export", path, path + "/evidence", "survey-reports",
                                  "exchange/overview"):
                        api.send(route, status=409)
                    api.send(path + "/actions", step(4, "approve"), status=409, role="reviewer")
                    self.assertEqual(api.send("defects?status=reported")[0]["status"], "reported")
                    api.send("knowledge/shares/" + did, status=409 if version == 4 else 404)
                    selection = dict(shared=True, items=[dict(id=did, version=0)])
                    for route in ("knowledge/shares/preview", "knowledge/shares"):
                        api.send(route, selection, status=409)

    def test_defect_activity_failure_rolls_back_case_and_order(self):
        api = self.api
        with api.service(demo=True):
            path = submit(api.send)
            before = api.send("defects")
            with closing(sqlite3.connect(api.demo)) as db, db:
                db.execute("""CREATE TRIGGER skip_order_action BEFORE INSERT ON activity_records
                           WHEN NEW.resource='defect' BEGIN SELECT RAISE(IGNORE); END""")
            api.send(path + "/actions", step(4, "approve"), 503, role="reviewer")
            self.assertEqual(api.send(path)["status"], "submitted")
            self.assertEqual(api.send("defects"), before)
            self.assertEqual(len(api.send("activity?resource=imagery", role="manager")["items"]), 4)
            with closing(sqlite3.connect(api.demo)) as db, db:
                db.execute("DROP TRIGGER skip_order_action")
            final = api.send(path + "/actions", step(4, "approve"), role="reviewer")
            self.assertEqual(api.send("activity?resource=defect", role="manager")["items"][0]["subjectId"],
                             final["defectId"])

    def test_each_upload_is_bounded_and_actions_keep_small_limit(self):
        api = self.api
        with api.service(demo=True):
            task = register(api.send)
            api.send("imagery", batch(task, size=512*1024 + 1), 400)
            api.send("imagery", dict(batch(task), extra="x" * (2*1024*1024)), 400)
            self.assertEqual(api.send("imagery")["items"], [])
            row = api.send("imagery", batch(task))
            path = "imagery/" + row["id"] + "/actions"
            response = api.send(path, step(1, "interpret", note="x" * 65536), 400)
            self.assertIn("长度", response["error"])
