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


def versioned(shared, *rows):
    keys = ("id", "version", "sourceVersion", "categoryVersion")
    return dict(shared=shared, items=[{key: row[key] for key in keys} for row in rows])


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

    def archive(self, description="虚构样例 · 采集值 100%_A", *, discovered=None, recovered=None,
                reported="2026-12-01T23:59:30+08:00", archived="2026-12-02T00:01:00+08:00"):
        report = dict(deviceId="S1-D2", categoryId="INV-TEMP", description=description, location="演示区域")
        submit = dict(action="submit", version=1, note="虚构复测结果")
        if discovered:
            report["discoveredAt"] = discovered
        if recovered:
            submit["recoveredAt"] = recovered
        with patch.object(defects, "now", return_value=reported):
            record = self.call(payload=report, module=defects)
        path = record["id"] + "/actions"
        with patch.object(defects, "now", return_value=archived):
            self.call(path, submit, module=defects)
            return self.call(path, dict(action="archive", version=2), "reviewer", module=defects)

    def test_discovery_bounds_are_inclusive_and_independent_of_report_and_archive(self):
        previous = self.archive(discovered="2026-11-30T23:59:59", recovered="2026-12-02T00:00")
        next_day = self.archive(discovered="2026-12-01T00:00")
        missing = self.archive(recovered="2026-12-02T00:00")
        first, second, unknown = [self.call("shares/" + r["id"]) for r in (previous, next_day, missing)]
        for key in ("discoveredAt", "recoveredAt", "recoverySeconds", "reportedAt", "archivedAt", "elapsedSeconds"):
            self.assertEqual(first[key], previous[key])
        self.assertEqual((first["recoverySeconds"], first["elapsedSeconds"], first["limitStatus"]),
                         (86401, 90, "within"))
        self.assertIsNone(second["recoveredAt"])
        self.assertIsNone(second["recoverySeconds"])
        self.assertIsNone(unknown["discoveredAt"])
        self.assertEqual(unknown["recoveredAt"], missing["recoveredAt"])
        self.assertIsNone(unknown["recoverySeconds"])
        self.assertTrue(all(c["discoveredAt"] is None for c in self.call()))
        self.assertCountEqual(self.call("shares?shared=false&month=2026-12"), [first, second, unknown])
        self.assertEqual(self.call("shares?discoveredTo=2026-11-30"), [first])
        self.assertEqual(self.call("shares?discoveredFrom=2026-12-01"), [second])
        self.assertEqual(self.call("shares?discoveredFrom=2026-12-02"), [])
        day = "shares?discoveredFrom=2026-11-30&discoveredTo=2026-11-30"
        self.assertEqual(self.call(day + "&month=2026-11"), [])
        self.assertEqual(self.call(day + "&month=2026-12&shared=false&location=演示区域"), [first])
        self.assertEqual(self.call(day + "&shared=true"), [])
        self.assertEqual(self.call(day + "&keyword=不匹配"), [])
        self.assertEqual(self.call(day, role="manager", sid="S2"), [])
        self.reject(403, day, role="reviewer", sid="S2")

        later = self.archive(discovered="2026-10-31T23:00", reported="2026-11-30T23:58:00+08:00",
                             archived="2026-12-01T00:05:00+08:00")
        row = self.call("shares/" + later["id"])
        self.assertEqual(self.call("shares?discoveredTo=2026-10-31&month=2026-11"), [row])
        self.assertEqual(self.call("shares?discoveredTo=2026-10-31&month=2026-12"), [])
        self.assertEqual(row["elapsedSeconds"], 420)

    def test_old_offsets_use_the_defect_day_in_lists_preview_and_publication(self):
        original = self.archive(discovered="2026-11-30T23:58:00", reported="2026-12-01T00:00:00+08:00",
                                archived="2026-12-01T00:01:00+08:00")
        did = original["id"]
        # 同一个瞬间，源记录是 UTC，发现时刻在另一时区。只调整测试库中两项的表示方式。
        with self.db:
            self.db.execute("UPDATE defects_records SET reportedAt=? WHERE stationId='S1' AND id=?",
                            ("2026-11-30T16:00:00Z", did))
            self.db.execute("UPDATE defects_history SET at=? WHERE stationId='S1' AND defectId=? AND version=1",
                            ("2026-11-30T16:00:00Z", did))
            self.db.execute("UPDATE defects_event_times SET observedAt=? WHERE stationId='S1' AND defectId=? AND version=1",
                            ("2026-12-01T00:58:00+09:00", did))
        row = self.call("shares/" + did)
        self.assertEqual((row["reportedAt"], row["discoveredAt"]), ("2026-11-30T16:00:00Z", "2026-12-01T00:58:00+09:00"))
        query = "month=2026-12&discoveredFrom=2026-11-30&discoveredTo=2026-11-30"
        self.assertEqual([item["id"] for item in self.call("?" + query, module=defects)], [did])
        self.assertEqual(self.call("shares?" + query), [row])
        self.assertEqual(row["elapsedSeconds"], 60)
        self.assertEqual(self.call("shares?shared=false&month=2026-11"), [])
        filters = dict(month="2026-12", discoveredFrom="2026-11-30", discoveredTo="2026-11-30")
        payload = dict(versioned(True, row), filters=filters)
        for path in ("shares/preview", "shares"):
            self.reject(409, path, dict(payload, filters=dict(filters, month="2026-11")))
        self.assertEqual(self.call("shares/preview", payload)["items"], [row])
        self.call("shares", payload)
        self.assertEqual([item["id"] for item in self.call("?month=2026-12", role="reviewer")], [did])
        self.assertNotIn(did, [item["id"] for item in self.call("?month=2026-11")])
        self.assertEqual(self.call("shares/" + did)["reportedAt"], row["reportedAt"])

    def test_invalid_or_naive_history_remains_visible_only_without_date_conditions(self):
        record = self.archive(discovered="2026-10-01T10:00")
        for value in ("2026-11-31T02:00:00+08:00", "2026-12-01T12:00:00", "2026-11-30T24:00:00Z"):
            with self.subTest(value=value), self.db:
                self.db.execute("UPDATE defects_records SET reportedAt=? WHERE id=?", (value,record["id"]))
                self.db.execute("UPDATE defects_event_times SET observedAt=? WHERE version=1 AND defectId=?",
                                (value,record["id"]))
            current = self.call("shares?shared=false")[0]
            self.assertEqual((current["reportedAt"], current["discoveredAt"]), (value, value))
            self.assertIsNone(current["elapsedSeconds"])
            for query in ("month=2026-11", "month=2026-12", "discoveredTo=2026-12-31", "discoveredFrom=2026-10-01"):
                self.assertEqual(self.call("shares?shared=false&" + query), [])

    def test_recovery_matches_original_time_zones_zero_and_unknown_duration(self):
        original = self.archive(discovered="2026-11-30T23:59:59", recovered="2026-11-30T23:59:59")
        did = original["id"]
        path = "shares/" + did
        self.assertEqual(self.call(path)["recoverySeconds"], 0)
        for value, seconds in (("2026-11-30T16:00:01Z", 2), ("2026-11-30T16:59:59+01:00", 0),
                               ("2026-11-30T15:59:58Z", None), ("2026-12-01T00:00:00", None),
                               ("无效时间", None)):
            with self.subTest(value=value):
                with self.db:
                    self.db.execute("""UPDATE defects_event_times SET observedAt=?
                                       WHERE stationId='S1' AND defectId=? AND version=2""", (value, did))
                source = self.call(did, module=defects)
                case = self.call(path)
                self.assertEqual((case["recoveredAt"], case["recoverySeconds"]), (value, seconds))
                self.assertEqual((case["recoveredAt"], case["recoverySeconds"]),
                                 (source["recoveredAt"], source["recoverySeconds"]))
                self.assertEqual(case["elapsedSeconds"], 90)

    def test_only_matching_submission_in_the_same_station_can_supply_recovery(self):
        original = self.archive(discovered="2026-12-01T23:58", recovered="2026-12-02T00:00")
        did = original["id"]
        path = "shares/" + did
        # 隔离库中保留另一站同号、同版但恢复时刻不同的虚构工单。
        with self.db:
            self.db.execute("""INSERT INTO defects_records
                SELECT 'S2',id,'S2-D2',deviceType,deviceName,categoryId,categoryName,description,
                       location,level,shutdown,lostKwh,reportedAt,status,result,version
                FROM defects_records WHERE stationId='S1' AND id=?""", (did,))
            self.db.execute("""INSERT INTO defects_history
                SELECT 'S2',defectId,version,action,status,role,at,note FROM defects_history
                WHERE stationId='S1' AND defectId=?""", (did,))
            self.db.executemany("INSERT INTO defects_event_times VALUES ('S2',?,?,?)",
                                [(did, 1, "2026-12-01T23:57:00+08:00"), (did, 2, "2026-12-01T23:57:05+08:00")])
        self.assertEqual(self.call(path)["recoverySeconds"], 120)
        self.assertEqual(self.call(path, role="manager", sid="S2")["recoverySeconds"], 5)
        self.reject(403, path, role="operator", sid="S2")
        for action, status in (("progress", "submitted"), ("submit", "returned")):
            with self.db:
                self.db.execute("""UPDATE defects_history SET action=?, status=?
                    WHERE stationId='S1' AND defectId=? AND version=2""", (action, status, did))
            case = self.call(path)
            self.assertEqual((case["recoveredAt"], case["recoverySeconds"]), (None, None))
            self.assertEqual(self.call("shares?shared=false"), [case])
            self.assertEqual(self.call("shares/preview", versioned(True, case))["items"], [case])
            self.assertEqual(self.call(path, role="manager", sid="S2")["recoverySeconds"], 5)

    def test_filtered_preview_and_confirmation_reject_hidden_cases_atomically(self):
        for discovery in ("2026-11-30T10:00", "2026-11-30T11:00", "2026-12-01T00:00", None):
            self.archive(discovered=discovery)
        filters = dict(discoveredFrom="2026-11-30", discoveredTo="2026-11-30", month="2026-12",
                       location="演示区域", deviceType="逆变器", categoryId="INV-TEMP", keyword="复测", shared="false")
        visible = self.call("shares?discoveredTo=2026-11-30")
        self.assertEqual(len(visible), 2)
        initial = self.call("shares?shared=false")
        payload = dict(versioned(True, *visible), filters=filters)
        before = self.db.total_changes
        for path in ("shares/preview", "shares"):
            for hidden in (r for r in initial if r not in visible):
                self.reject(409, path, dict(versioned(True, *visible, hidden), filters=filters))
            for changes in (dict(location=""), dict(keyword="隐藏"), dict(month="2026-11"), dict(shared="true")):
                self.reject(409, path, dict(payload, filters=dict(filters, **changes)))
            for role in ("manager", "reviewer"):
                self.reject(403, path, payload, role)
        preview = self.call("shares/preview", payload)
        self.assertEqual(preview["items"], visible)
        self.assertEqual(self.db.total_changes, before)
        self.call("shares", payload)
        self.reject(409, "shares", payload)
        self.assertCountEqual(self.call("shares?shared=false"), [r for r in initial if r not in visible])
        for row in visible:
            self.assertEqual(self.call(row["id"])["discoveredAt"], row["discoveredAt"])

        published = self.call("shares?shared=true&discoveredTo=2026-11-30")
        self.assertEqual(len(published), 2)
        sample = self.call("example-S1-D1")
        cancel = dict(versioned(False, *published), filters=dict(filters, shared="true"))
        self.assertEqual(self.call("shares/preview", cancel)["items"], published)
        # 预览后改了日期，旧选择不能在新的筛选条件下确认。
        self.reject(409, "shares", dict(cancel, filters=dict(discoveredFrom="2026-12-01")))
        for path in ("shares/preview", "shares"):
            mixed = dict(versioned(False, *published, sample), filters=cancel["filters"])
            self.reject(409, path, mixed)
        self.assertEqual(self.call("shares?shared=true&discoveredTo=2026-11-30"), published)
        self.call("shares", cancel)
        self.assertEqual(self.call("shares?shared=true&discoveredTo=2026-11-30"), [])
        self.assertEqual(self.call(sample["id"]), sample)

    def test_bad_discovery_filters_leave_sharing_unchanged(self):
        row = self.call()[0]
        for query in ("discoveredFrom=", "discoveredTo=2026-11-30&discoveredTo=2026-12-01",
                      "discoveredFrom=2026-02-29", "discoveredTo=20261130", "discoveredTo=2026-11-30T00:00",
                      "discoveredFrom=2026-12-01&discoveredTo=2026-11-30"):
            self.reject(400, "shares?" + query)
        self.reject(400, "?discoveredFrom=2026-11-30")
        self.reject(400, "shares/" + row["id"] + "?discoveredTo=2026-11-30")
        for filters in (None, [], dict(stationId="S2"), dict(discoveredTo=False),
                        dict(discoveredFrom="2026-02-29"), dict(discoveredFrom="2026-12-01", discoveredTo="2026-11-30")):
            for path in ("shares/preview", "shares"):
                self.reject(400, path, dict(versioned(False, row), filters=filters))
        self.assertEqual(self.call(row["id"]), row)

    def test_legacy_database_without_observations_stays_unknown_after_initialization(self):
        path = "shares/" + self.archive()["id"]
        case = self.call(path)
        self.call("shares", change(True, case))
        published = self.call(path)
        # 从内存夹具复制旧表及数据，省略尚未引入的事件时刻表。
        with closing(sqlite3.connect(":memory:")) as old:
            old.row_factory = sqlite3.Row
            old.executescript("\n".join(sql for sql in self.db.iterdump() if "defects_event_times" not in sql))
            old.execute("PRAGMA foreign_keys=ON")
            self.assertIsNone(published["discoveredAt"])
            self.assertIsNone(published["recoveredAt"])
            self.assertIsNone(published["recoverySeconds"])
            self.assertEqual(request(old, path), published)
            self.assertEqual(request(old, published["id"]), published)
            self.assertEqual(request(old, "shares/preview", versioned(False, published))["items"], [published])
            self.assertEqual(request(old, "shares?discoveredTo=2026-12-31"), [])
            with old:
                defects.initialize(old)
                knowledge.initialize(old)
            self.assertEqual(request(old, path), published)
            self.assertEqual(request(old, "shares?discoveredFrom=2026-01-01"), [])
            self.assertEqual(request(old, path + "/history"), self.call(path + "/history"))

    def test_categories_are_current_station_report_choices(self):
        for suffix in ("", "?deviceId=S1-D1", "?deviceType=逆变器&keyword=通信"):
            path = "categories" + suffix
            choices = self.call(path, module=defects)
            self.assertTrue(choices)
            self.assertEqual(self.call(path), [dict(c, enabled=True) for c in choices])
            self.assertTrue(all(c["limitHours"] > 0 for c in choices))
        self.reject(404, "categories?deviceId=S2-D1", role="manager")
        self.reject(400, "categories?deviceId=S1-D1&includeVersion=1")
        self.reject(400, "categories/manage?includeVersion=1")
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
                self.assertIsNone(row["recoveredAt"])
                self.assertIsNone(row["recoverySeconds"])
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

    def test_archive_order_uses_actual_time_then_id(self):
        early = self.archive(archived="2026-12-02T00:01:00+08:00")
        late = self.archive(archived="2026-12-01T16:01:00.000001Z")
        same = self.archive(archived="2026-12-01T11:01:00-05:00")
        unknown = self.archive(archived="2026-12-03T00:01:00")
        expected = [late["id"], *sorted([early["id"], same["id"]]), unknown["id"]]
        managed = self.call("shares?month=2026-12")
        self.assertEqual([r["id"] for r in managed], expected)
        self.call("shares", change(True, *managed))
        self.assertEqual([r["id"] for r in self.call("?month=2026-12")], expected)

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

    def test_location_duration_and_missing_values(self):
        item = self.call("?deviceType=逆变器&categoryId=INV-COMM&location=方阵一区")[0]
        self.assertEqual((item["limitHours"], item["elapsedSeconds"], item["limitStatus"]),
                         (4, 5100, "within"))
        self.assertIsNone(item["sourceVersion"])
        self.assertEqual(self.call("?location=方阵一"), [])
        self.assertEqual(self.call("?location=方阵二区", role="manager"), [])
        self.reject(400, "?location=甲&location=乙")
        self.reject(400, "?location=")
        for end, seconds, status in (
                ("2026-11-06T08:15:00+08:00", 0, "within"),
                ("2026-11-06T12:15:00+08:00", 14400, "within"),
                ("2026-11-06T12:15:01+08:00", 14401, "over"),
                ("2026-11-06T08:14:59+08:00", None, None),
                ("2026-11-06T09:00:00", None, None), ("无效时间", None, None), (None, None, None)):
            with self.db:
                self.db.execute("UPDATE knowledge_examples SET archivedAt=? WHERE stationId=? AND id=?",
                                (end, "S1", item["id"]))
            row = self.call(item["id"])
            self.assertEqual((row["elapsedSeconds"], row["limitStatus"]), (seconds, status))
        with self.db:
            self.db.execute("UPDATE knowledge_examples SET categoryId=?, archivedAt=? WHERE id=?",
                            ("unknown", item["archivedAt"], item["id"]))
        row = self.call(item["id"])
        self.assertEqual(row["elapsedSeconds"], 5100)
        for key in ("currentCategoryName", "categoryVersion", "categoryEnabled", "limitHours", "limitStatus"):
            self.assertIsNone(row[key])

    def test_preview_rechecks_versions_and_records_withdrawal(self):
        original = self.archive()
        other = self.archive("虚构样例 · 另一台设备")
        ids = [original["id"], other["id"]]
        cases = [self.call("shares/" + key) for key in ids]
        payload = versioned(True, *cases)
        before = self.db.total_changes
        preview = self.call("shares/preview", payload)
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(preview["items"], cases)
        self.assertEqual(cases[0]["sourceVersion"], original["version"])
        self.assertEqual(cases[0]["elapsedSeconds"], 90)
        for field in ("sourceVersion", "categoryVersion"):
            bad = versioned(True, *cases)
            bad["items"][1][field] = 999
            self.reject(409, "shares/preview", bad)
            self.reject(409, "shares", bad)
            bad["items"][1][field] = True
            self.reject(400, "shares", bad)
        for key in ids:
            self.assertEqual(self.call("shares/" + key + "/history"), [])
        self.call("shares", versioned(True, *preview["items"]))
        self.reject(409, "shares", payload)
        published = [self.call(key) for key in ids]
        cancel = versioned(False, *published)
        self.assertEqual(self.call("shares/preview", cancel)["items"], published)
        self.reject(400, "shares", dict(cancel, note="文" * 1001))
        canceled = self.call("shares", dict(cancel, note="  虚构复核说明  "))
        for key in ids:
            self.reject(404, key)
            log = self.call("shares/" + key + "/history", role="reviewer")
            self.assertEqual([r["action"] for r in log], ["withdraw", "share"])
            self.assertEqual([r["version"] for r in log], [2, 1])
            self.assertEqual(log[0], dict(action="withdraw", role="operator", version=2,
                                          sourceVersion=3, note="虚构复核说明",
                                          changedAt=canceled["changedAt"]))
            self.assertEqual(log[1]["note"], "")
        self.assertEqual(self.call(ids[0], module=defects), original)

    def test_preview_permissions_and_history_scope(self):
        local = self.call()[0]
        other = self.call(role="manager", sid="S2")[0]
        payload = versioned(False, local)
        for role in ("reviewer", "manager"):
            self.reject(403, "shares/preview", payload, role)
        self.reject(403, "shares/preview", payload, sid="S2")
        self.reject(404, "shares/preview", versioned(False, local, other))
        self.reject(404, "shares/" + other["id"] + "/history", role="manager")
        self.reject(409, "shares/preview", change(True, dict(id="demo-S1-D3", version=0)))
        self.reject(400, "shares/preview?stationId=S2", payload)
        self.reject(400, "shares/" + local["id"] + "/history?stationId=S2")
        self.assertEqual(self.call(local["id"]), local)

    def test_missing_archive_event_is_not_a_publishable_source(self):
        # 仅在内存夹具模拟归档事件缺失的历史工单。
        with patch.object(defects, "_event"):
            record = self.archive()
        self.assertEqual(record["status"], "archived")
        self.reject(404, "shares/" + record["id"])
        payload = change(True, dict(id=record["id"], version=0))
        for path in ("shares/preview", "shares"):
            self.reject(409, path, payload)
        self.assertEqual(self.call("shares?shared=false"), [])

    def test_changed_category_requires_new_preview_and_retains_original_name(self):
        row = self.call("example-S1-D1")
        before = self.call("shares/preview", versioned(False, row))
        with self.db:
            current = defects.handle(self.db, "PUT", "S1", ["categories", row["categoryId"]], {},
                                     "operator", dict(name="虚构新类别名", limitHours=1, enabled=False,
                                                      version=row["categoryVersion"], reason="虚构调整"))
        self.assertEqual(self.call("categories/manage?enabled=false"), [current])
        self.assertNotIn(row["categoryId"], {c["id"] for c in self.call("categories")})
        self.reject(409, "shares", versioned(False, *before["items"]))
        case = self.call(row["id"])
        self.assertEqual(case["categoryName"], row["categoryName"])
        self.assertEqual(case["currentCategoryName"], current["name"])
        self.assertEqual((case["categoryEnabled"], case["limitHours"], case["limitStatus"]),
                         (False, 1, "over"))
        self.assertEqual(self.call("shares/" + row["id"] + "/history"), [])
        self.call("shares", versioned(False, case))

    def test_publication_does_not_follow_a_different_source_version(self):
        did = self.archive()["id"]
        case = self.call("shares/" + did)
        self.call("shares", versioned(True, case))
        # 在隔离的共享记录中模拟来源工单已换版本，原工单不变。
        with self.db:
            self.db.execute("UPDATE knowledge_share_history SET sourceVersion=? WHERE caseId=?",
                            (case["sourceVersion"] - 1, did))
        self.reject(404, did)
        current = self.call("shares/" + did)
        self.assertFalse(current["shared"])
        self.assertEqual(current["version"], 1)
        self.call("shares", versioned(True, current))
        self.assertEqual(self.call(did)["version"], 2)

    def test_existing_share_keeps_state_without_fabricated_history(self):
        with closing(connect()) as old:
            with old:
                defects.initialize(old)
                old.execute("""CREATE TABLE knowledge_shares (
                    stationId TEXT, caseId TEXT, shared INTEGER, version INTEGER, changedAt TEXT,
                    PRIMARY KEY (stationId,caseId))""")
                old.execute("INSERT INTO knowledge_shares VALUES (?,?,?,?,?)",
                            ("S1", "example-S1-D1", 0, 6, "2026-11-20T10:00:00+08:00"))
                knowledge.initialize(old)
            path = "shares/example-S1-D1"
            row = request(old, path)
            self.assertEqual((row["shared"], row["version"]), (False, 6))
            self.assertEqual(request(old, path + "/history"), [])
            request(old, "shares", change(True, row))
            with old:
                knowledge.initialize(old)
            self.assertEqual([e["version"] for e in request(old, path + "/history")], [7])

    def test_rollback_and_idempotent_initialization(self):
        item = self.call()[0]
        self.db.execute("BEGIN IMMEDIATE")
        knowledge.handle(self.db, "POST", "S1", ["shares"], {}, "operator", change(False, item))
        knowledge.initialize(self.db)
        self.db.rollback()
        self.assertEqual(self.call(item["id"]), item)
        self.assertEqual(self.call("shares/" + item["id"] + "/history"), [])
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
                history = request(db, "shares/" + row["id"] + "/history")
                self.assertEqual([e["version"] for e in history], [2])


if __name__ == "__main__":
    unittest.main()
