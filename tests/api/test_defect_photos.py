"""在独立回环服务和临时库核对虚构缺陷的分步附图、回读与事务。"""
import json
import secrets
import sqlite3
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from threading import Barrier

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
from identity import create_account, test_business

if __package__:
    from .test_inspection_photos import photo, sample
else:
    from test_inspection_photos import photo, sample


DEFECTS = "/stations/S1/defects"
ACTIVITY = "/stations/S1/activity?resource=defect"
REPORT = dict(deviceId="S1-D1", categoryId="INV-COMM", description="虚构附图核对",
              discoveredAt="2024-02-29T08:30")


def pictures(*sides):
    # 仅用测试代码生成无元数据的纯色 PNG，按非排序顺序上传。
    return [dict(photo(side), name=f" 虚构样图-{side}.png ") for side in sides]


class DefectPhotoTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def action(self, item, action, status=200, **fields):
        role = "reviewer" if action in ("return", "archive") else "operator"
        body = dict(action=action, version=item["version"], note="虚构处置")
        body.update(fields)
        saved = self.request(role, f"{DEFECTS}/{item['id']}/actions", body, status)
        if status == 200:
            self.assertEqual(saved["version"], item["version"] + 1)
            self.assertEqual(saved["history"][:-1], item["history"])
            self.assertEqual(saved["history"][-1]["action"], action)
            self.assertNotIn("photos", saved)
            self.assertNotIn("dataUrl", json.dumps(saved))
        return saved

    def download(self, role, path, content):
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request("GET", "/api" + path, headers=self.headers[role])
            response = client.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers.get_content_type(), "image/png")
            self.assertEqual(response.headers.get_content_disposition(), "attachment")
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            self.assertEqual(response.read(), content)

    def check_history(self, item, images):
        path = f"{DEFECTS}/{item['id']}"
        history = item["history"]
        self.assertEqual([e["version"] for e in history], list(range(1, item["version"] + 1)))
        self.assertEqual([e["version"] for e in history if "photos" in e], list(images))
        for role in ("operator", "reviewer", self.reader):
            self.assertEqual(self.request(role, path), item)
            self.assertEqual(self.request(role, path + "/history"), history)
        ids = set()
        for version, sides in images.items():
            refs = history[version - 1]["photos"]
            self.assertEqual(len(refs), len(sides))
            for ref, side in zip(refs, sides):
                raw = sample(side)
                self.assertEqual(ref, dict(id=ref["id"], name=f"虚构样图-{side}.png",
                                           mime="image/png", size=len(raw)))
                self.assertNotIn(ref["id"], ids)
                ids.add(ref["id"])
                for role in ("operator", "reviewer", self.reader):
                    self.download(role, path + "/photos/" + ref["id"], raw)
        with closing(sqlite3.connect(self.db)) as db:
            stored = db.execute("SELECT id FROM defects_photos WHERE stationId=? AND defectId=?",
                                ("S1", item["id"]))
            self.assertEqual({row[0] for row in stored}, ids)
            rounds = db.execute("""SELECT version FROM defects_photo_rounds
                                   WHERE stationId='S1' AND defectId=? ORDER BY version""", (item["id"],))
            self.assertEqual([r[0] for r in rounds], list(images))

    def workflow(self, item, other, foreign, demo):
        shots = pictures(160, 3, 12)
        self.assertGreater(len(sample(160)), 64 * 1024)
        self.assertGreater(len(json.dumps(shots)), 64 * 1024)
        self.check_history(item, {})
        self.request("operator", DEFECTS, dict(REPORT, photos=[]), 400)
        self.action(item, "start", 400, photos=[])
        started = self.action(item, "start")
        actions = f"{DEFECTS}/{item['id']}/actions"
        body = dict(action="progress", version=2, note="虚构进展", photos=shots)
        for role in ("reviewer", self.reader):
            self.request(role, actions, body, 403)
        self.action(started, "progress", 400, note=" ", photos=shots)
        self.action(started, "progress", 400, photos=pictures(2, 3, 4, 5))
        progress = self.action(started, "progress", photos=shots)
        pid = progress["history"][-1]["photos"][0]["id"]
        path = f"{DEFECTS}/{item['id']}/photos/{pid}"
        self.request("operator", path + "?extra=1", status=400)
        self.request("reviewer", f"{DEFECTS}/{other['id']}/photos/{pid}", status=404)
        self.request("operator", path.replace("/S1/", "/S2/"), status=403)
        self.request("manager", path.replace("/S1/", "/S2/"), status=404)
        self.request("manager", f"/stations/S2/defects/{foreign['id']}/photos/{pid}", status=404)
        if not demo:
            self.request("manager", path, status=403)
            self.request(None, path, status=401)
        self.action(progress, "submit", 400, photos=[dict(id=pid)])
        self.action(progress, "submit", 400, photos=pictures(4), recoveredAt="2024-02-29T08:29")
        submitted = self.action(progress, "submit", photos=pictures(9, 5), recoveredAt="2024-02-29T09:15")
        self.action(submitted, "return", 400, photos=[])
        returned = self.action(submitted, "return")
        self.assertIsNone(returned["recoveredAt"])
        self.download("operator", path, sample(160))
        updated = self.action(returned, "progress", photos=[])
        self.assertEqual(updated["status"], "returned")
        first = submitted["history"][-1]["photos"][0]
        self.action(updated, "submit", 400, photos=[photo(6), dict(id=first["id"])])
        revised = self.action(updated, "submit", photos=pictures(7), recoveredAt="2024-02-29T10:00")
        self.action(revised, "archive", 400, photos=[])
        done = self.action(revised, "archive")
        self.assertEqual((done["status"], done["version"]), ("archived", 8))
        self.assertEqual([e["action"] for e in done["history"]],
                         ["report", "start", "progress", "submit", "return", "progress", "submit", "archive"])
        self.assertEqual([e["recoverySeconds"] for e in done["history"] if e["action"] == "submit"],
                         [2700, 5400])
        self.action(done, "progress", 409, photos=pictures(6))
        self.check_history(done, {3: (160, 3, 12), 4: (9, 5), 7: (7,)})
        return done

    def competing_progress(self, item):
        # 两条进展都不改变状态，只有版本能区分同一工单上的竞争提交。
        ready = Barrier(2, timeout=5)

        def save(side):
            headers = {**self.headers["operator"], "Content-Type": "application/json"}
            body = dict(action="progress", version=item["version"], note=f"虚构进展 {side}",
                        photos=pictures(side))
            with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
                ready.wait()
                client.request("POST", f"/api{DEFECTS}/{item['id']}/actions", json.dumps(body), headers)
                response = client.getresponse()
                return response.status, side, json.load(response)

        with ThreadPoolExecutor(max_workers=2) as pool:
            success, conflict = sorted(pool.map(save, (8, 6)))
        self.assertEqual((success[0], conflict[0]), (200, 409))
        self.assertTrue(conflict[2]["error"].strip())
        _, side, saved = success
        self.assertEqual(saved["history"][-1]["note"], f"虚构进展 {side}")
        self.assertEqual(saved["version"], 2)
        self.check_history(saved, {2: (side,)})
        return saved, side

    def rollback(self, item, side):
        # 仅在本用例临时库中让事务最后的操作记录写入失败，验证图片与工单同步回滚。
        before = self.request(self.reader, ACTIVITY)
        with closing(sqlite3.connect(self.db)) as db:
            with db:
                db.execute("""CREATE TRIGGER reject_record BEFORE INSERT ON activity_records
                              WHEN NEW.resource='defect'
                              BEGIN SELECT RAISE(ABORT, '虚构事务回滚'); END""")
            try:
                self.action(item, "submit", 503, photos=pictures(10, 11), recoveredAt="2024-02-29T10:00")
            finally:
                with db:
                    db.execute("DROP TRIGGER reject_record")
        self.assertEqual(self.request(self.reader, ACTIVITY), before)
        self.check_history(item, {2: (side,)})
        saved = self.action(item, "submit", recoveredAt="2024-02-29T10:00")
        self.check_history(saved, {2: (side,)})
        return saved

    def exercise(self, demo):
        self.db = self.demo if demo else self.business
        with self.service(demo=demo):
            self.reader = "manager"
            if not demo:
                # 原管理者仅能查看二站，另以同站管理者核对只读权限。
                fields = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
                create_account(self.accounts, **fields, role="manager", stations=["S1"])
                login = self.request(None, "/login", fields)
                self.assertEqual((login["role"], login["stations"]), ("manager", ["S1"]))
                self.reader = "reader"
                self.headers[self.reader] = {"Authorization": "Bearer " + login["token"]}
            foreign = self.request("manager", "/stations/S2/defects")
            self.assertTrue(foreign)
            first = self.request("operator", DEFECTS, REPORT)
            second = self.request("operator", DEFECTS, dict(REPORT, description="虚构同站对照"))
            archived = self.workflow(first, second, foreign[0], demo)
            progress, side = self.competing_progress(second)
            submitted = self.rollback(progress, side)
            rows = self.request(self.reader, ACTIVITY)["items"]
            expected = [(item["id"], event["version"]) for item in (archived, submitted)
                        for event in item["history"]]
            self.assertCountEqual([(r["subjectId"], r["version"]) for r in rows], expected)
            self.assertEqual(self.request("manager", "/stations/S2/defects"), foreign)

    def test_demo_roles(self):
        self.exercise(demo=True)

    def test_independent_accounts(self):
        self.exercise(demo=False)

    def test_bad_earlier_round_after_restart_blocks_download_and_archive_only_for_its_owner(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                self.restart_with_damage(demo)

    def restart_with_damage(self, demo):
        def activity_count():
            with closing(sqlite3.connect(self.db)) as db:
                return db.execute("SELECT count(*) FROM activity_records WHERE resource='defect'").fetchone()[0]

        self.db = self.demo if demo else self.business
        with self.service(demo=demo):
            first = self.request("operator", DEFECTS, REPORT)
            progress = self.action(first, "progress", photos=pictures(4, 5))
            item = self.action(progress, "submit", photos=pictures(6))
            other = self.action(self.request("operator", DEFECTS, REPORT), "submit", photos=pictures(7))
            before = activity_count()
        refs = progress["history"][-1]["photos"]
        path = f"{DEFECTS}/{item['id']}"
        sibling = path + "/photos/" + refs[1]["id"]
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE defects_photos SET content=zeroblob(length(content)) WHERE id=?",
                       (refs[0]["id"],))
        with self.service(demo=demo):
            for ref in refs:
                result = self.request("reviewer", path + "/photos/" + ref["id"], status=409)
                self.assertEqual(result, {"error": "消缺附图与原记录不符"})
            self.request("operator", sibling.replace("/S1/", "/S2/"), status=403)
            self.request("reviewer", sibling.replace(item["id"], other["id"]), status=404)
            if not demo:
                self.request(None, sibling, status=401)
                self.request("manager", sibling, status=403)
            self.request("operator", path + "/actions", dict(action="archive", version=3), 403)
            self.assertNotEqual(self.action(progress, "archive", 409)["error"], result["error"])
            self.assertEqual(self.action(item, "archive", 409), result)
            self.assertEqual(self.request("reviewer", path), item)
            self.assertEqual(activity_count(), before)
            self.download("operator", path + "/photos/" + item["history"][-1]["photos"][0]["id"],
                          sample(6))
            self.assertEqual(self.action(other, "archive")["status"], "archived")
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE defects_photos SET content=? WHERE id=?", (sample(4), refs[0]["id"]))
        with self.service(demo=demo):
            self.download("reviewer", sibling, sample(5))
            self.assertEqual(self.action(item, "archive")["status"], "archived")


if __name__ == "__main__":
    unittest.main()
