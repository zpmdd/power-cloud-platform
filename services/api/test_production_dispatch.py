"""虚构项目部跨站下达，实测请求重放、作用域与整批事务。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
import json
from secrets import token_hex
import sqlite3
import unittest

import test_accounts_http
import test_trial_stations
from check_business_restore import check_project_records
from restore_support import Mismatch


class ProjectDispatch(unittest.TestCase):
    setUp = test_accounts_http.AccountServerTest.setUp
    start = test_accounts_http.AccountServerTest.start
    request = test_accounts_http.AccountServerTest.request
    login = test_accounts_http.AccountServerTest.login
    send = test_trial_stations.TrialStations.send
    new = test_trial_stations.TrialStations.new
    trials = test_trial_stations.TrialStations.catalog
    base = "production/dispatch"

    def setup_stations(self):
        self.start(local=False)
        self.sid = self.send(self.trials, self.new())["stationId"]
        self.other = self.send(self.trials, self.new(name="青池", projectMode="own"))["stationId"]

    def draft(self, *ids):
        return dict(preview=True, projectId="PROJECT-S1", items=[
            dict(stationId=sid, planId=sid + "-PP1", planVersion=1,
                 startDate="2026-11-10", endDate="2026-11-15") for sid in ids])

    def confirm(self, preview, draft):
        return dict(draft, preview=False, snapshot=preview["snapshot"], requestId=token_hex(16))

    def tasks(self, sid):
        # 先核实站内最新依据，再逐字段比对跨站派单的冻结回执。
        current = self.send(f"stations/{sid}/production/tasks")
        for task in current:
            revision = task.pop("taskRevision")
            data = json.dumps(task, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
            self.assertEqual(revision, sha256(data.encode()).hexdigest())
        return current

    def test_selected_only_and_concurrent_retries(self):
        self.setup_stations()
        projects = self.send(self.base)["stations"]
        self.assertEqual([(s["stationId"], s["projectId"]) for s in projects if s["projectId"] == "PROJECT-S1"],
                         [("S1", "PROJECT-S1"), (self.sid, "PROJECT-S1")])
        self.assertTrue(all(p["stationId"] == s["stationId"] and p["version"] == 1
                            for s in projects for p in s["plans"]))
        only = self.draft("S1")
        first = self.send(self.base, self.confirm(self.send(self.base, only), only))["tasks"][0]
        self.assertEqual((self.tasks("S1"), self.tasks(self.sid)), ([first], []))
        draft = self.draft("S1", self.sid)
        preview = self.send(self.base, draft)
        self.assertEqual([t["id"] for t in preview["tasks"]], ["preview-1", "preview-2"])
        self.assertEqual(self.tasks("S1"), [first])
        body = self.confirm(preview, draft)
        path = self.base + "/" + body["requestId"]
        self.send(path, code=404)
        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(pool.map(lambda _: self.send(self.base, body), range(3)))
        receipt = self.send(path)
        self.assertEqual(results, [receipt] * 3)
        self.assertEqual(receipt["snapshot"], preview["snapshot"])
        self.assertFalse(receipt["preview"])
        self.assertEqual([t["stationId"] for t in receipt["tasks"]], ["S1", self.sid])
        for i, task in enumerate(receipt["tasks"]):
            sid = task["stationId"]
            self.assertEqual(self.tasks(sid), [task] if i else [task, first])
            audit = self.send(f"stations/{sid}/activity?resource=production", role="manager")["items"]
            self.assertEqual([(a["subjectId"], a["action"]) for a in audit if a["subjectId"] == task["id"]],
                             [(task["id"], "按项目部批量下达")])
        self.send(self.base, dict(body, items=body["items"][::-1]), 409)
        self.assertEqual(self.tasks(self.other), [])

    def test_recheck_scope_and_plan_revision(self):
        self.setup_stations()
        draft = self.draft("S1", self.sid)
        body = self.confirm(self.send(self.base, draft), draft)
        saved = self.send(self.base, body)
        path = self.base + "/" + body["requestId"]
        plan = next(s["plans"][0] for s in self.send(self.base)["stations"] if s["stationId"] == self.sid)
        plan_id = plan.pop("id")
        plan.pop("stationId")
        self.send(f"stations/{self.sid}/production/plans/{plan_id}",
                  dict(plan, reason="虚构调整", description="变更范围"), put=True)
        self.send(self.base, dict(body, requestId=token_hex(16)), 409)
        self.assertEqual(self.send(self.base, body), saved)
        self.assertEqual(self.tasks("S1"), saved["tasks"][:1])
        update = dict(version=1, ownerAlias="临时（虚构）", description="测试暂停", status="inactive")
        self.send(self.trials + "/" + self.sid, update, put=True)
        self.send(path, code=403)
        self.send(self.base, body, 403)
        self.send(self.base, draft, 403)
        self.assertNotIn(self.sid, [s["stationId"] for s in self.send(self.base)["stations"]])
        self.send(self.trials + "/" + self.sid, dict(update, version=2, status="active"), put=True)
        self.assertEqual(self.send(path), saved)

    def test_batch_scope_dates_snapshot_and_atomic_audit(self):
        self.setup_stations()
        for role in ("manager", "reviewer"):
            self.send(self.base, code=403, role=role)
            self.send(self.base, self.draft("S1"), 403, role)
        self.send(self.base + "?station=S1", code=400)
        for ids, code in [((), 400), (("S1", "S1"), 400), (("S1", "S2"), 403),
                          (("S1", self.other), 409), (("S1", "no-site"), 403)]:
            self.send(self.base, self.draft(*ids), code)
        draft = self.draft("S1", self.sid)
        body = self.confirm(self.send(self.base, draft), draft)
        for field, value, code in [("planVersion", True, 400), ("planId", "S1-PP1", 404),
                                   ("planVersion", 8, 409), ("startDate", "2026-11-16", 400),
                                   ("endDate", "2026-11-18", 409), ("stationId", [], 400)]:
            changed = dict(body, items=[body["items"][0], dict(body["items"][1], **{field: value})])
            self.send(self.base, changed, code)
        self.send(self.base, dict(body, requestId=""), 400)
        self.send(self.base, dict(body, snapshot="0" * 64), 409)
        self.send(self.base, dict(body, preview=True), 400)
        with closing(sqlite3.connect(self.demo)) as db, db:
            db.execute("""CREATE TRIGGER stop_batch BEFORE INSERT ON activity_records
                          WHEN NEW.stationId != 'S1' BEGIN SELECT RAISE(ABORT,'rollback'); END""")
        self.send(self.base, body, 503)
        self.send(self.base + "/" + body["requestId"], code=404)
        for sid in ("S1", self.sid):
            self.assertEqual(self.tasks(sid), [])
            self.assertEqual(self.send(f"stations/{sid}/activity?resource=production", role="manager")["items"], [])
        with closing(sqlite3.connect(self.demo)) as db, db:
            db.execute("DROP TRIGGER stop_batch")
        self.assertEqual(len(self.send(self.base, body)["tasks"]), 2)

    def test_local_actors_have_separate_receipts_and_original_scope(self):
        self.start()
        alpha = self.login("operator", "S1")
        beta = self.login("operator", "S1")
        self.assertEqual([s["stationId"] for s in self.request(self.base, alpha)["stations"]], ["S1"])
        self.request(self.base, beta, method="POST", body=self.draft("S1", "S2"), status=403)
        draft = self.draft("S1")
        body = self.confirm(self.request(self.base, alpha, method="POST", body=draft), draft)
        saved = self.request(self.base, alpha, method="POST", body=body)
        path = self.base + "/" + body["requestId"]
        self.request(path, beta, status=404)
        self.assertEqual(self.request(path, alpha), saved)
        self.assertEqual(self.request(self.base, alpha, method="POST", body=body), saved)

    def test_contradictory_first_event_cannot_confirm_repeat_or_reseal(self):
        self.setup_stations()
        draft = self.draft("S1", self.sid)
        body = self.confirm(self.send(self.base, draft), draft)
        receipt = self.send(self.base, body)
        path = self.base + "/" + body["requestId"]
        initial = receipt["tasks"][0]
        with closing(sqlite3.connect(self.demo)) as db:
            db.row_factory = sqlite3.Row
            # 两个存放位置即便同步混入了后续动作，也不能据此宣称下达回执可信。
            for extra in ({"photos": [{"id": "a" * 32}]}, {"itemResults": {}}, {"before": {}}):
                wrong = json.loads(json.dumps(receipt))
                event = wrong["tasks"][0]["history"][0]
                event.update(extra)
                with self.subTest(field=next(iter(extra))), db:
                    db.execute("UPDATE production_project_batches SET receipt=?", (json.dumps(wrong),))
                    db.execute("UPDATE production_tasks SET history=? WHERE id=?",
                               (json.dumps([event]), initial["id"]))
                self.send(path, code=503)
                self.send(self.base, body, code=503)
                with self.assertRaises(Mismatch):
                    check_project_records(db)
                self.assertEqual(db.execute("SELECT count(*) FROM production_tasks").fetchone()[0], 2)
                self.assertEqual(db.execute("SELECT count(*) FROM production_project_batches").fetchone()[0], 1)
            with db:
                db.execute("UPDATE production_project_batches SET receipt=?", (json.dumps(receipt),))
                db.execute("UPDATE production_tasks SET history=? WHERE id=?",
                           (json.dumps(initial["history"]), initial["id"]))
            check_project_records(db)
        self.assertEqual(self.send(path), receipt)
        self.assertEqual(self.send(self.base, body), receipt)

    def test_first_plan_version_must_remain_an_integer_in_both_histories(self):
        self.start(local=False)
        draft = self.draft("S1")
        body = self.confirm(self.send(self.base, draft), draft)
        receipt = self.send(self.base, body)
        path = self.base + "/" + body["requestId"]
        initial = receipt["tasks"][0]
        with closing(sqlite3.connect(self.demo)) as db:
            db.row_factory = sqlite3.Row
            for value in (True, 1.0, 2):
                for location in ("receipt", "record", "both"):
                    with self.subTest(value=repr(value), location=location):
                        copy = json.loads(json.dumps(receipt))
                        copy["tasks"][0]["history"][0]["planVersion"] = value
                        evidence = receipt if location == "record" else copy
                        history = initial["history"] if location == "receipt" else copy["tasks"][0]["history"]
                        with db:
                            db.execute("UPDATE production_project_batches SET receipt=?", (json.dumps(evidence),))
                            db.execute("UPDATE production_tasks SET history=? WHERE id=?",
                                       (json.dumps(history), initial["id"]))
                        self.send(path, code=503)
                        self.send(self.base, body, code=503)
                        with self.assertRaises(Mismatch):
                            check_project_records(db)
                        self.assertEqual(len(self.tasks("S1")), 1)
            with db:
                db.execute("UPDATE production_project_batches SET receipt=?", (json.dumps(receipt),))
                db.execute("UPDATE production_tasks SET history=? WHERE id=?",
                           (json.dumps(initial["history"]), initial["id"]))
            check_project_records(db)
            self.assertEqual(self.send(path), receipt)
            self.assertEqual(self.send(self.base, body), receipt)

    def test_original_receipt_after_reschedule_and_missing_evidence(self):
        self.setup_stations()
        draft = self.draft("S1", self.sid)
        receipt = self.send(self.base, self.confirm(self.send(self.base, draft), draft))
        first = receipt["tasks"][0]
        path = "stations/S1/production/tasks/" + first["id"]
        self.send(path, dict(startDate="2026-11-14", endDate="2026-11-19", version=1, reason="调整日期"), put=True)
        with closing(sqlite3.connect(self.demo)) as db:
            db.row_factory = sqlite3.Row
            check_project_records(db)
            for statement in ("DELETE FROM production_project_batches",
                              "UPDATE production_project_batches SET signature='changed'",
                              "DELETE FROM activity_records WHERE resource='production'",
                              "UPDATE production_tasks SET planName='改名'",
                              "UPDATE checklists_project_months SET projectId='moved' WHERE stationId='S1'"):
                with self.subTest(statement=statement):
                    self.assertGreater(db.execute(statement).rowcount, 0)
                    with self.assertRaises(Mismatch):
                        check_project_records(db)
                    db.rollback()
            check_project_records(db)
