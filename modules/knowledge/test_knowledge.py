"""使用本地虚构工单和独立 SQLite 库验证知识库与缺陷的联动。"""

import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier
from unittest.mock import patch
from urllib.parse import parse_qs

from domain import Problem
from modules import defects, knowledge


def connect(path=":memory:"):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def request(db, path="", payload=None, role="operator", sid="S1", module=knowledge):
    route, _, search = path.partition("?")
    tail = route.split("/") if route else []
    query = parse_qs(search, keep_blank_values=True)
    with db:
        db.execute("BEGIN" if payload is None else "BEGIN IMMEDIATE")
        result = module.handle(db, "GET" if payload is None else "POST", sid,
                               tail, query, role, payload or {})
    return json.loads(json.dumps(result, allow_nan=False))


def change(shared, *rows):
    return dict(shared=shared, items=[dict(id=r["id"], version=r["version"]) for r in rows])


class KnowledgeTest(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        with self.db:
            defects.initialize(self.db)
            knowledge.initialize(self.db)

    def call(self, *args, **kwargs):
        return request(self.db, *args, **kwargs)

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertTrue(str(caught.exception))

    def archive(self, description="虚构样例 · 采集值 100%_A"):
        with patch.object(defects, "now", return_value="2026-12-01T23:59:30+08:00"):
            record = self.call(payload=dict(deviceId="S1-D2", categoryId="INV-TEMP",
                                            description=description, location="演示区域"),
                               module=defects)
        path = record["id"] + "/actions"
        self.call(path, dict(action="submit", version=1, note="虚构复测结果"), module=defects)
        with patch.object(defects, "now", return_value="2026-12-02T00:01:00+08:00"):
            return self.call(path, dict(action="archive", version=2), "reviewer", module=defects)

    def test_categories_are_current_station_report_choices(self):
        for suffix in ("", "?deviceId=S1-D1", "?deviceType=逆变器&keyword=通信"):
            path = "categories" + suffix
            choices = self.call(path, module=defects)
            self.assertTrue(choices)
            self.assertEqual(self.call(path), [dict(c, enabled=True) for c in choices])
            self.assertTrue(all(c["limitHours"] > 0 for c in choices))
        self.reject(404, "categories?deviceId=S2-D1", role="manager")
        self.reject(404, "categories", {"enabled": False})
        self.assertNotIn("enabled", defects.CATEGORIES[0])

    def test_independent_examples_and_station_isolation(self):
        self.assertEqual(self.call("stats", module=defects)["byStatus"]["archived"], 0)
        first = self.call()
        second = self.call(sid="S2", role="manager")
        self.assertTrue(first and second)
        self.assertEqual(first, self.call("shares"))
        for sid, rows in (("S1", first), ("S2", second)):
            for row in rows:
                self.assertEqual((row["stationId"], row["source"]), (sid, "example"))
                self.assertTrue(row["deviceId"].startswith(sid + "-"))
                self.assertIn("虚构", row["description"])
                self.assertTrue(row["shared"])
                self.assertGreater(row["elapsedSeconds"], 0)
        other_id = second[0]["id"]
        for path in (other_id, "shares/" + other_id):
            self.reject(404, path, role="manager")
        self.reject(404, "shares", change(False, first[0], second[0]))
        self.assertEqual(self.call(), first)
        self.assertEqual(self.call(sid="S2", role="manager"), second)
        for role in ("operator", "reviewer", "unknown"):
            self.reject(403, sid="S2", role=role)
            self.reject(403, "shares", change(False, second[0]), role, "S2")
        for role in ("reviewer", "manager"):
            self.assertEqual(first, self.call("shares", role=role))
            self.reject(403, "shares", change(False, first[0]), role)
        self.reject(403, "shares", change(False, second[0]), "manager", "S2")

    def test_report_submit_archive_publish_withdraw_republish(self):
        original = self.archive()
        did = original["id"]
        self.reject(404, did)
        self.assertEqual(self.call("?month=2026-12"), [])
        pending = self.call("shares/" + did)
        self.assertEqual(self.call("shares?shared=false"), [pending])
        self.assertEqual((pending["version"], pending["shared"], pending["changedAt"]), (0, False, None))
        self.assertEqual(pending["elapsedSeconds"], 90)
        self.assertEqual(pending["archivedAt"], original["history"][-1]["at"])
        self.assertEqual(pending["source"], "defect")
        for key in ("deviceId", "deviceName", "categoryName", "location", "description", "result"):
            self.assertEqual(pending[key], original[key])
        published = self.call("shares", change(True, pending))
        self.assertEqual(published["items"], [dict(id=did, version=1)])
        found = self.call(did, role="reviewer")
        self.assertEqual(found, dict(pending, shared=True, version=1, changedAt=published["changedAt"]))
        self.assertEqual([found], self.call("?deviceType=逆变器&categoryId=INV-TEMP&month=2026-12"))
        self.assertEqual([found], self.call("?keyword=100%25_a"))
        self.assertEqual([found], self.call("?keyword=复测结果"))
        self.assertEqual(self.call("?deviceType=气象站&categoryId=INV-TEMP"), [])
        self.assertEqual(self.call("?month=2027-01"), [])
        self.call("shares", change(False, found))
        self.reject(404, did)
        self.assertEqual(self.call("?keyword=演示区域"), [])
        withdrawn = self.call("shares/" + did)
        self.assertFalse(withdrawn["shared"])
        self.assertEqual(withdrawn["version"], 2)
        self.reject(409, "shares", change(True, pending))
        self.call("shares", change(True, withdrawn))
        self.assertEqual(self.call(did)["version"], 3)
        self.assertEqual(self.call(did, module=defects), original)

    def test_only_archived_records_are_eligible(self):
        report = self.call(module=defects)[0]
        did = report["id"]
        for action, role in (("submit", "operator"), ("return", "reviewer"), (None, None)):
            self.reject(404, "shares/" + did)
            self.reject(409, "shares", change(True, dict(id=did, version=0)))
            if action:
                report = self.call(did + "/actions", dict(action=action, version=report["version"],
                                                         note="虚构演示"), role, module=defects)
        self.assertEqual(self.call("shares?shared=false"), [])

    def test_batch_is_all_or_nothing_and_versions_are_independent(self):
        for text in ("虚构样例甲", "虚构样例乙"):
            self.archive(text)
        first, last = self.call("shares?shared=false")
        absent = dict(id="missing", version=0)
        open_case = dict(id=self.call("demo-S1-D3", module=defects)["id"], version=0)
        for invalid, status in ((absent, 404), (open_case, 409), (dict(last, version=1), 409),
                                (first, 400), (self.call()[0], 409)):
            self.reject(status, "shares", change(True, first, invalid))
            self.assertEqual(self.call("shares?shared=false"), [first, last])
        response = self.call("shares", change(True, first, last))
        self.assertEqual(response["items"], [dict(id=r["id"], version=1) for r in (first, last)])
        both = self.call("shares?shared=true&month=2026-12")
        self.assertEqual(len(both), 2)
        self.assertEqual({r["changedAt"] for r in both}, {response["changedAt"]})
        self.call("shares", change(False, *both))
        self.assertEqual(self.call("?month=2026-12"), [])

    def test_invalid_payloads_filters_and_paths(self):
        item = self.call()[0]
        valid = change(False, item)
        for data in ({}, dict(valid, stationId="S2"), dict(valid, shared=1),
                     dict(valid, items=[]), dict(valid, items="item"), dict(valid, items=[{}] * 101),
                     dict(valid, items=[None]), dict(valid, items=[dict(id=" ", version=1)]),
                     dict(valid, items=[dict(id=item["id"], version=True)]),
                     dict(valid, items=[dict(id=item["id"], version=1, stationId="S2")])):
            self.reject(400, "shares", data)
        self.reject(400, "shares?stationId=S2", valid)
        for path in ("?keyword=", "?deviceType=SVG&deviceType=主变", "?month=2026-00",
                     "?shared=false", "?stationId=S2", "shares?shared=0", item["id"] + "?keyword=x"):
            self.reject(400, path)
        self.reject(404, "shares/a/b")
        self.reject(404, "", valid)
        self.assertEqual(self.call(item["id"]), item)

    def test_rollback_and_idempotent_initialization(self):
        item = self.call()[0]
        self.db.execute("BEGIN IMMEDIATE")
        knowledge.handle(self.db, "POST", "S1", ["shares"], {}, "operator", change(False, item))
        knowledge.initialize(self.db)
        self.db.rollback()
        self.assertEqual(self.call(item["id"]), item)
        self.call("shares", change(False, item))
        current = self.call("shares")
        with self.db:
            knowledge.initialize(self.db)
            knowledge.initialize(self.db)
        self.assertEqual(current, self.call("shares"))
        self.reject(404, item["id"])

    def test_concurrent_updates_and_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "local.sqlite"
            with closing(connect(path)) as db:
                with db:
                    defects.initialize(db)
                    knowledge.initialize(db)
                row = request(db)[0]
            gate = Barrier(2)

            def write():
                with closing(connect(path)) as conn:
                    gate.wait(timeout=5)
                    try:
                        request(conn, "shares", change(False, row))
                        return 200
                    except Problem as exc:
                        return exc.status

            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(write) for _ in range(2)]
                self.assertEqual(sorted(f.result() for f in futures), [200, 409])
            with closing(connect(path)) as db:
                with db:
                    defects.initialize(db)
                    knowledge.initialize(db)
                result = request(db, "shares/" + row["id"])
                self.assertEqual((result["shared"], result["version"]), (False, 2))


if __name__ == "__main__":
    unittest.main()
