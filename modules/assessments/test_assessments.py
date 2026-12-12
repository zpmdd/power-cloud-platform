"""两个细则考核的虚构样例与业务边界。"""

import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier, Thread
from unittest.mock import patch
from urllib.parse import parse_qs

import server
from domain import Problem
from modules import assessments


class AssessmentTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("BEGIN")
        assessments.initialize(self.db)
        self.entry = dict(month="2027-01", itemId="S1-I2", value=5, kind="penalty",
                          amountFen=101, note="  虚构样例 · 响应时间记录  ")
        self.approval = dict(version=1, note="  已核对  ")

    def call(self, path="", *, method="GET", sid="S1", role="operator", query="", body=None):
        result = assessments.handle(self.db, method, sid, path.split("/") if path else [],
                                    parse_qs(query, keep_blank_values=True), role, body or {})
        return json.loads(json.dumps(result, allow_nan=False))

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as raised:
            self.call(*args, **kwargs)
        self.assertEqual(raised.exception.status, status)

    def test_initialization_is_idempotent_and_transactional(self):
        initial = self.call()
        assessments.initialize(self.db)
        self.assertEqual(self.call(), initial)
        self.assertEqual(self.db.execute("SELECT count(*) FROM assessments_history").fetchone()[0], 24)
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(self.db.execute("SELECT name FROM sqlite_master").fetchall(), [])

    def test_catalog_month_status_and_amounts(self):
        data = self.call()
        self.assertIn("虚构", data["notice"])
        self.assertEqual((data["stationId"], data["month"]), ("S1", "2026-11"))
        self.assertEqual(len(data["items"]), 3)
        self.assertEqual((data["rewardFen"], data["penaltyFen"]), (165050, 20705))
        self.assertEqual([r["status"] for r in data["records"]], ["pending", "pending", "confirmed"])
        for row in data["records"]:
            self.assertIn(dict(id=row["itemId"], name=row["itemName"], unit=row["unit"]), data["items"])
            self.assertIs(type(row["amountFen"]), int)
        result = self.call(query="month=2026-10&status=confirmed")
        self.assertEqual(self.call(query="month=2026-10")["penaltyFen"], 18025)
        self.assertEqual([r["month"] for r in result["records"]], ["2026-10"])
        self.assertEqual((result["rewardFen"], result["penaltyFen"]), (125050, 0))
        pending = self.call(query="status=pending")
        self.assertEqual((pending["rewardFen"], pending["penaltyFen"]), (40000, 20705))
        empty = self.call(query="month=2027-01")
        self.assertEqual((empty["records"], empty["rewardFen"], empty["penaltyFen"]), ([], 0, 0))
        self.assertEqual(empty["items"], data["items"])

    def test_register_confirm_and_history_survive_reinitialization(self):
        created = self.call(method="POST", body=self.entry)
        self.assertIn("虚构", created["notice"])
        rid = created["id"]
        self.assertEqual((created["status"], created["version"]), ("pending", 1))
        self.assertEqual(created["history"][0]["at"], created["registeredAt"])
        self.assertEqual(self.call(rid, role="manager"), created)
        self.assertEqual(self.call(query="month=2027-01&status=pending")["penaltyFen"], 101)
        confirmed = self.call(rid + "/confirm", method="POST", role="reviewer", body=self.approval)
        self.assertEqual((confirmed["status"], confirmed["version"]), ("confirmed", 2))
        self.assertEqual([(e["version"], e["action"], e["role"], e["note"]) for e in confirmed["history"]],
                         [(1, "register", "operator", self.entry["note"].strip()),
                          (2, "confirm", "reviewer", "已核对")])
        for event in confirmed["history"]:
            self.assertEqual(datetime.fromisoformat(event["at"]).utcoffset(), timedelta(hours=8))
        assessments.initialize(self.db)
        self.assertEqual(self.call(rid), confirmed)
        self.assertEqual(self.call(query="month=2027-01&status=pending")["records"], [])
        self.assertEqual(self.call(query="month=2027-01&status=confirmed")["penaltyFen"], 101)

    def test_confirmation_only_once_with_matching_version(self):
        rid = self.call(query="status=pending")["records"][0]["id"]
        action = rid + "/confirm"
        for version, status in ((True, 400), ("1", 400), (1.0, 400), (0, 409), (2, 409)):
            self.reject(status, action, method="POST", role="reviewer", body=dict(self.approval, version=version))
        for invalid in ({"note": "  "}, {"note": "字" * 1001}, {"amountFen": 1}, {"role": "manager"}):
            self.reject(400, action, method="POST", role="reviewer", body={**self.approval, **invalid})
        self.assertEqual(len(self.call(rid)["history"]), 1)
        saved = self.call(action, method="POST", role="reviewer", body=self.approval)
        for version in (1, 2):
            self.reject(409, action, method="POST", role="reviewer", body=dict(self.approval, version=version))
        assessments.initialize(self.db)
        self.assertEqual(self.call(rid), saved)

    def test_station_and_role_boundaries(self):
        other = self.call(sid="S2", role="manager")
        self.assertTrue(all(r["stationId"] == "S2" for r in other["records"]))
        rid = other["records"][0]["id"]
        self.reject(404, rid, role="manager")
        self.reject(404, rid + "/confirm", method="POST", role="reviewer", body=self.approval)
        self.reject(404, method="POST", body=dict(self.entry, itemId=other["items"][0]["id"]))
        for role in ("operator", "reviewer", "unknown"):
            self.reject(403, sid="S2", role=role)
        for role in ("reviewer", "manager"):
            self.reject(403, method="POST", role=role, body=self.entry)
        path = self.call()["records"][0]["id"] + "/confirm"
        for role in ("operator", "manager"):
            self.reject(403, path, method="POST", role=role, body=self.approval)
        self.assertEqual(other, self.call(sid="S2", role="manager"))

    def test_input_types_bounds_and_untrusted_fields(self):
        for field in ("amountFen", "value"):
            for value in (True, 1.0, 2.3, "1", None, 0, -1, 10**9, 10**30):
                with self.subTest(field=field, value=value):
                    self.reject(400, method="POST", body={**self.entry, field: value})
        for patch in ({"month": "2026-13"}, {"month": 202611}, {"kind": "other"}, {"kind": []},
                      {"itemId": None}, {"itemId": " "},
                      {"note": None}, {"note": " \n "}, {"note": "字" * 1001}, {"unit": "次"},
                      {"id": "x"}, {"version": 1}, {"status": "confirmed"}, {"stationId": "S2"}):
            self.reject(400, method="POST", body={**self.entry, **patch})
        self.assertEqual(self.call(query="month=2027-01")["records"], [])
        for amount in (1, 999999999):
            self.call(method="POST", body=dict(self.entry, kind="reward", amountFen=amount))
        self.assertEqual(self.call(query="month=2027-01")["rewardFen"], 10**9)

    def test_invalid_filter_or_route(self):
        for query in ("month=", "month=0000-01", "month=2026-1", "month=2026-00",
                      "month=2026-11&month=2026-11", "status=", "status=done",
                      "status=pending&status=confirmed", "stationId=S2"):
            self.reject(400, query=query)
        self.reject(404, "unknown")
        self.reject(404, "unknown/confirm", method="POST", role="reviewer", body=self.approval)
        self.reject(404, method="PUT", body=self.entry)

    def test_outer_transaction_rolls_back_record_and_event_together(self):
        rid = self.call()["records"][0]["id"]
        before = self.call(rid)
        self.db.commit()
        self.db.execute("BEGIN IMMEDIATE")
        self.call(rid + "/confirm", method="POST", role="reviewer", body=self.approval)
        self.db.rollback()
        self.assertEqual(before, self.call(rid))


class AssessmentHttpTests(unittest.TestCase):
    def test_concurrent_confirmation_and_reopen(self):
        with TemporaryDirectory() as tmp, patch.dict(server.REGISTRY, assessments=assessments):
            path = Path(tmp) / "sample.sqlite"
            with closing(sqlite3.connect(path)) as db, db:
                db.row_factory = sqlite3.Row
                assessments.initialize(db)
            with ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as http:
                http.db_path = path
                thread = Thread(target=http.serve_forever, args=(0.05,))
                thread.start()

                def request(role, suffix="", body=None, station="S1"):
                    with closing(HTTPConnection(*http.server_address, timeout=10)) as conn:
                        conn.request("POST" if body else "GET",
                                     f"/api/stations/{station}/assessments{suffix}",
                                     json.dumps(body) if body else None,
                                     {"X-Demo-Role": role, "Content-Type": "application/json"})
                        response = conn.getresponse()
                        return response.status, json.load(response)

                try:
                    self.assertEqual(request("operator", station="S2")[0], 403)
                    status, report = request("operator", "?month=2027-02")
                    self.assertEqual((status, report["records"]), (200, []))
                    body = dict(itemId=report["items"][0]["id"], month=report["month"], kind="reward",
                                value=1, amountFen=29, note="虚构样例 · 登记")
                    self.assertEqual(request("manager", body=body)[0], 403)
                    status, saved = request("operator", body=body)
                    self.assertEqual(status, 200)
                    suffix = "/" + saved["id"]
                    barrier = Barrier(2, timeout=5)

                    def confirm(remark):
                        barrier.wait()
                        return request("reviewer", suffix + "/confirm",
                                       dict(version=saved["version"], note=remark))

                    with ThreadPoolExecutor(max_workers=2) as pool:
                        results = sorted(pool.map(confirm, ["核对甲", "核对乙"]))
                    self.assertEqual([code for code, _ in results], [200, 409])
                    self.assertIn("error", results[1][1])
                    confirmed = results[0][1]
                    self.assertEqual(request("manager", suffix), (200, confirmed))
                    self.assertEqual(len(confirmed["history"]), 2)
                    self.assertEqual(request("manager", suffix, station="S2")[0], 404)
                    self.assertEqual(request("operator", "?month=2027-02&status=confirmed")[1]["rewardFen"], 29)
                finally:
                    http.shutdown()
                    thread.join()

            with closing(sqlite3.connect(path)) as db, db:
                db.row_factory = sqlite3.Row
                assessments.initialize(db)
                self.assertEqual(assessments.handle(db, "GET", "S1", [saved["id"]], {}, "manager", {}), confirmed)


if __name__ == "__main__":
    unittest.main()
