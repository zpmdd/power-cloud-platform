"""只使用本地虚构设备和隔离的 SQLite 库。"""

import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from threading import Barrier
from urllib.parse import parse_qs

from domain import Problem, devices
from modules import defects


REPORT = dict(deviceId="S1-D1", categoryId="INV-COMM", description="  虚构通信告警  ")


def connect(path=":memory:"):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


class DefectTest(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        with self.db:
            defects.initialize(self.db)

    def call(self, path="", body=None, role="operator", sid="S1"):
        route, _, search = path.partition("?")
        tail = route.split("/") if route else []
        query = parse_qs(search, keep_blank_values=True)
        with self.db:
            method = "GET" if body is None else "POST"
            if method == "POST":
                self.db.execute("BEGIN IMMEDIATE")
            data = defects.handle(self.db, method, sid, tail, query, role, body or {})
        self.assertEqual(data, json.loads(json.dumps(data)))
        return data

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertTrue(str(caught.exception))

    def test_categories_match_station_devices(self):
        for device in devices("S1"):
            choices = self.call("categories?deviceId=" + device["id"])
            self.assertTrue(choices)
            self.assertEqual(choices, self.call("categories?deviceType=" + device["type"]))
            self.assertTrue(all(c["deviceType"] == device["type"] for c in choices))
            item = self.call(body=dict(REPORT, deviceId=device["id"], categoryId=choices[0]["id"]))
            self.assertEqual(item["deviceName"], device["name"])
            self.assertEqual(item["deviceType"], device["type"])
            self.assertEqual(item["categoryName"], choices[0]["name"])
        choices = self.call("categories?deviceId=S1-D1&keyword=通信")
        self.assertEqual([c["id"] for c in choices], ["INV-COMM"])
        self.assertEqual(self.call("categories?deviceType=主变&deviceId=S1-D1"), [])

    def test_return_resubmit_archive_and_timeline(self):
        item = self.call(body=dict(REPORT, location="模拟区", level="major",
                                   shutdown=True, lostKwh=0))
        did = item["id"]
        self.assertEqual((item["stationId"], item["description"], item["status"],
                          item["version"], item["result"]), ("S1", "虚构通信告警", "reported", 1, ""))
        self.assertIs(item["shutdown"], True)
        self.assertEqual(item["lostKwh"], 0)
        self.assertEqual(item["reportedAt"], item["history"][0]["at"])
        steps = [
            ("operator", "submit", "已恢复通信", "submitted", "已恢复通信"),
            ("reviewer", "return", "补充复测结果", "returned", "已恢复通信"),
            ("operator", "submit", "复测无告警", "submitted", "复测无告警"),
            ("reviewer", "archive", "", "archived", "复测无告警"),
        ]
        for version, (role, action, remark, status, result) in enumerate(steps, 2):
            payload = dict(action=action, version=version - 1)
            if remark:
                payload["note"] = remark
            previous = item["history"]
            item = self.call(did + "/actions", payload, role)
            self.assertEqual((item["status"], item["version"], item["result"]),
                             (status, version, result))
            self.assertEqual(item["history"][:-1], previous)
            event = item["history"][-1]
            self.assertEqual((event["version"], event["role"], event["action"],
                              event["note"], event["status"]),
                             (version, role, action, remark, status))
            self.assertEqual(self.call("stats?deviceId=S1-D1")["byStatus"][status], 1)
        history = self.call(did + "/history", role="manager")
        self.assertEqual(history, item["history"])
        self.assertEqual(history[0]["action"], "report")
        self.assertEqual([e["version"] for e in history], [1, 2, 3, 4, 5])
        for event in history:
            self.assertEqual(datetime.fromisoformat(event["at"]).utcoffset(), timedelta(hours=8))
        for role, action in (("operator", "submit"), ("reviewer", "return"), ("reviewer", "archive")):
            self.reject(409, did + "/actions", dict(action=action, version=5, note="重试"), role)
        self.assertEqual(self.call(did), item)

    def test_station_boundaries_and_roles(self):
        first = self.call()[0]
        second = self.call(sid="S2", role="manager")[0]
        self.assertEqual(second["stationId"], "S2")
        original = self.call(second["id"], sid="S2", role="manager")
        for role in ("operator", "reviewer"):
            self.reject(403, sid="S2", role=role)
        self.reject(403, role="unknown")
        self.reject(404, "categories?deviceId=S2-D5")
        self.reject(404, body=dict(REPORT, deviceId=second["deviceId"]))
        self.reject(404, second["id"], role="manager")
        self.reject(404, first["id"] + "/history", role="manager", sid="S2")
        self.assertEqual(self.call("?deviceId=S2-D5"), [])
        self.assertEqual(self.call("stats?deviceId=S1-D3", role="manager", sid="S2")["total"], 0)
        submit = dict(action="submit", version=1, note="已处理")
        self.reject(404, second["id"] + "/actions", submit)
        path = first["id"] + "/actions"
        for role in ("manager", "reviewer"):
            self.reject(403, body=REPORT, role=role)
            self.reject(403, path, submit, role)
        self.call(path, submit)
        for role in ("operator", "manager"):
            for action in ("archive", "return"):
                self.reject(403, path, dict(action=action, version=2, note="复核"), role)
        self.assertEqual(self.call(first["id"])["version"], 2)
        self.assertEqual(self.call(second["id"], sid="S2", role="manager"), original)

    def test_invalid_reports_do_not_create_records(self):
        before = self.call()
        for change in ({"description": " "}, {"description": []}, {"description": "a" * 1001},
                       {"categoryId": "BOX-DISPLAY"}, {"deviceId": None}, {"level": "unknown"},
                       {"lostKwh": True}, {"lostKwh": -1}, {"lostKwh": 1.5}, {"shutdown": 1},
                       {"location": {}}, {"stationId": "S2"}, {"status": "archived"}):
            with self.subTest(change=change):
                self.reject(400, body=dict(REPORT, **change))
        self.reject(404, body=dict(REPORT, categoryId="missing"))
        self.reject(404, body=dict(REPORT, deviceId="missing"))
        self.assertEqual(self.call(), before)

    def test_reject_invalid_transition_or_version_without_appending(self):
        item = self.call(body=REPORT)
        path = item["id"] + "/actions"
        submit = dict(action="submit", version=1, note="已处理")
        self.reject(409, path, dict(action="archive", version=1), "reviewer")
        for change in ({"action": []}, {"action": "invalid"}, {"note": " "}, {"version": True},
                       {"version": 1.0}, {"version": "1"}, {"version": None}, {"role": "reviewer"}):
            self.reject(400, path, dict(submit, **change))
        self.assertEqual(self.call(item["id"]), item)
        submitted = self.call(path, submit)
        self.reject(409, path, submit)
        self.reject(409, path, dict(action="archive", version=1), "reviewer")
        self.reject(400, path, dict(action="return", version=2), "reviewer")
        self.assertEqual(self.call(item["id"]), submitted)
        self.call(path, dict(action="return", version=2, note="补充"), "reviewer")
        self.reject(409, path, dict(action="archive", version=3), "reviewer")

    def test_list_and_stats_use_same_filters(self):
        item = self.call(body=dict(REPORT, location="虚构区域 A%", level="major"))
        path = item["id"] + "/actions"
        self.call(path, dict(action="submit", note="已处理", version=1))
        self.call(path, dict(action="archive", version=2), "reviewer")
        self.call(body=REPORT)
        self.call(body=dict(REPORT, deviceId="S1-D5", categoryId="BOX-DISPLAY"))
        self.assertEqual(self.call("stats")["byDeviceType"], {"逆变器": 3, "箱变": 1})
        query = "?deviceType=逆变器&categoryId=INV-COMM&deviceId=S1-D1"
        for extra, total, active in (("", 2, 1), ("&keyword=通信", 2, 1),
                                     ("&level=major&keyword=a%25", 1, 0),
                                     ("&status=archived", 1, 0), ("&status=returned", 0, 0)):
            rows = self.call(query + extra)
            stats = self.call("stats" + query + extra)
            self.assertEqual(len(rows), total)
            self.assertEqual((stats["total"], stats["open"]), (total, active))
            self.assertEqual(stats["byCategory"], {"INV-COMM": total} if total else {})
            self.assertEqual(stats["byDeviceType"], {"逆变器": total} if total else {})
            self.assertEqual(stats["byStatus"], dict(reported=active, submitted=0,
                                                     returned=0, archived=total - active))
        self.assertEqual(self.call("?keyword=逆变器+01"), self.call(query))
        self.assertTrue(self.call("stats?month=2026-11")["total"])
        self.assertEqual(self.call("stats?month=1999-01")["total"], 0)
        for bad in ("status=", "status=unknown", "level=bad", "month=2026-13",
                    "status=reported&status=archived", "stationId=S2"):
            self.reject(400, "?" + bad)
            self.reject(400, "stats?" + bad)

    def test_initialization_and_actions_respect_callers_transaction(self):
        self.db.execute("BEGIN IMMEDIATE")
        defects.initialize(self.db)
        item = defects.handle(self.db, "POST", "S1", [], {}, "operator", REPORT)
        defects.handle(self.db, "POST", "S1", [item["id"], "actions"], {}, "operator",
                       dict(action="submit", version=1, note="演示"))
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.reject(404, item["id"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_history").fetchone()[0], 2)
        self.assertEqual(self.db.execute("PRAGMA foreign_key_check").fetchall(), [])


class ConcurrencyTest(unittest.TestCase):
    def test_only_one_review_wins_and_survives_reinitialization(self):
        gate = Barrier(2, timeout=5)
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as root:
            path = Path(root) / "defects.sqlite"
            with closing(connect(path)) as db, db:
                defects.initialize(db)
                did = defects.handle(db, "GET", "S1", [], {}, "operator", {})[0]["id"]
                defects.handle(db, "POST", "S1", [did, "actions"], {}, "operator",
                               dict(action="submit", version=1, note="已处理"))

            def review(action):
                with closing(connect(path)) as db, db:
                    gate.wait()
                    db.execute("BEGIN IMMEDIATE")
                    try:
                        defects.handle(db, "POST", "S1", [did, "actions"], {}, "reviewer",
                                       dict(action=action, version=2, note="复核"))
                    except Problem as exc:
                        return exc.status
                    return 200

            with ThreadPoolExecutor(2) as pool:
                actions = ["archive", "return"]
                results = list(pool.map(review, actions))
            self.assertEqual(sorted(results), [200, 409])
            with closing(connect(path)) as db, db:
                defects.initialize(db)
                item = defects.handle(db, "GET", "S1", [did], {}, "manager", {})
                self.assertEqual((item["version"], len(item["history"])), (3, 3))
                self.assertEqual(item["history"][-1]["action"], actions[results.index(200)])
                self.assertEqual(item["history"][-1]["status"], item["status"])
                self.assertEqual(len(defects.handle(db, "GET", "S1", [], {}, "manager", {})), 1)
