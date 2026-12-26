"""以固定的虚构时间核对每次填报的发现、处理与恢复信息。"""

from datetime import datetime, timedelta
from unittest.mock import patch
from urllib.parse import urlencode

import testkit
from domain import devices
from modules import defects

if __package__:
    from .test_defects import DefectCase, REPORT
else:
    from test_defects import DefectCase, REPORT


class OccurrenceTest(DefectCase):
    def setUp(self):
        super().setUp()
        clock = patch.object(defects, "now", return_value="2026-11-01T01:00:00+08:00")
        self.clock = clock.start()
        self.addCleanup(clock.stop)

    def action(self, item, action, **fields):
        role = "reviewer" if action in ("return", "archive") else "operator"
        body = dict(action=action, version=item["version"], **fields)
        result = self.call(item["id"] + "/actions", body, role)
        self.assertEqual(result["version"], item["version"] + 1)
        self.assertEqual(result["history"][:-1], item["history"])
        return result

    def test_month_filter_keeps_local_boundary_days_at_extreme_offsets(self):
        key = self.call(body=REPORT)["id"]
        for month, stamp, selected in (
                ("1000-01", "0999-12-30T16:01:00-23:59", True),
                ("2024-02", "2024-01-30T16:00:59.999999-23:59", False),
                ("2024-02", "2024-01-30 16:01-23:59", True),
                ("2024-02", "2024-02-29T15:59:59.999999Z", True),
                ("2024-02", "2024-03-01T15:58:59+23:59", True),
                ("2024-02", "2024-03-01T15:59:00+23:59", False),
                ("2024-02", "2024-02-30T00:00:00+08:00", False),
                ("9999-12", "9999-12-31T15:59:59Z", True),
                ("9999-12", "9999-12-31T16:00:00Z", False)):
            with self.subTest(month=month, stamp=stamp):
                with testkit.transaction(self.db):
                    self.db.execute("UPDATE defects_records SET reportedAt=? WHERE id=?", (stamp, key))
                self.assertEqual(key in {row["id"] for row in self.call("?month=" + month)}, selected)

    def test_date_range_keeps_offset_boundaries_with_one_or_both_ends(self):
        key = self.call(body=dict(REPORT, discoveredAt="2026-11-01T00:00"))["id"]
        for day, stamp, local_day in (
                ("0001-01-01", "0001-01-01T00:00+08:00", "0001-01-01"),
                ("0001-01-01", "0001-01-01T00:00+08:01", None),
                ("2024-02-01", "2024-01-30T16:00:59.999999-23:59", "2024-01-31"),
                ("2024-02-01", "2024-01-30 16:01-23:59", "2024-02-01"),
                ("2024-02-29", "2024-03-01T15:58:59.999999+23:59", "2024-02-29"),
                ("2024-02-29", "2024-03-01T15:59+23:59", "2024-03-01"),
                ("2024-02-29", "2024-02-29T23:59", None),
                ("2024-02-29", "2024-02-30T00:00:00Z", None),
                ("9999-12-30", "9999-12-31T00:00+23:59", "9999-12-30"),
                ("9999-12-31", "9999-12-31T15:59:59.999999Z", "9999-12-31"),
                ("9999-12-31", "9999-12-31T16:00Z", None)):
            with testkit.transaction(self.db):
                self.db.execute("UPDATE defects_records SET reportedAt=? WHERE id=?", (stamp, key))
                self.db.execute("UPDATE defects_event_times SET observedAt=? WHERE defectId=?", (stamp, key))
            for start, end in (("startDate", "endDate"), ("discoveredFrom", "discoveredTo")):
                for bounds in ({start: day}, {end: day}, {start: day, end: day}):
                    with self.subTest(stamp=stamp, bounds=bounds):
                        expected = local_day is not None and (
                            bounds.get(start, "0001-01-01") <= local_day <= bounds.get(end, "9999-12-31"))
                        selected = {row["id"] for row in self.call("?" + urlencode(bounds))}
                        self.assertEqual(key in selected, expected)

    def test_legacy_date_bounds_and_long_fractional_duration(self):
        from modules.defects.timestamps import elapsed, local_time

        key = self.call(body=REPORT)["id"]
        for stamp, expected in (("0001-01-01T00:00+08:00", "0001-01-01"),
                                ("0001-01-01T00:00+08:01", None),
                                ("9999-12-31T15:59:59.999999Z", "9999-12-31"),
                                ("9999-12-31T16:00Z", None)):
            parsed = local_time(stamp)
            self.assertEqual(parsed and parsed.date().isoformat(), expected)
            with testkit.transaction(self.db):
                self.db.execute("UPDATE defects_records SET reportedAt=? WHERE id=?", (stamp, key))
            day = stamp[:10]
            selected = self.call(f"?startDate={day}&endDate={day}")
            self.assertEqual(key in {row["id"] for row in selected}, expected is not None)
        days = (datetime(2400, 1, 1) - datetime(2000, 1, 1)).days
        self.assertEqual(elapsed("2000-01-01T00:00:00.000001Z", "2400-01-01T00:00Z"), days * 86400 - 1)

    def test_recovery_compares_exact_instants_for_legacy_events(self):
        for stamp, valid, seconds in (
                ("2026-10-31T16:00:00.000001Z", "2026-11-01T00:01:00", 59),
                ("2026-11-01T08:00:00+16:00", "2026-11-01T00:00:00", 0),
                ("2026-10-31T16:00:00", None, None)):
            item = self.call(body=dict(REPORT, discoveredAt="2026-11-01T00:00"))
            with testkit.transaction(self.db):
                self.db.execute("UPDATE defects_event_times SET observedAt=? WHERE defectId=?",
                                (stamp, item["id"]))
            item = self.call(item["id"])
            rejected = "2026-11-01T00:00:00" if seconds == 59 else "2026-10-31T23:59:59"
            body = dict(version=1, action="submit", note="虚构复测", recoveredAt=rejected)
            self.reject(400, item["id"] + "/actions", body)
            self.assertEqual(self.call(item["id"]), item)
            saved = self.action(item, "submit", note="虚构复核", recoveredAt=valid)
            self.assertEqual(saved["discoveredAt"], stamp)
            self.assertEqual(saved["recoverySeconds"], seconds)
            self.assertEqual(saved["history"][-1]["recoverySeconds"], seconds)

    def test_discovery_start_progress_and_two_submissions(self):
        equipment = list(devices("S1"))
        item = self.call(body=dict(REPORT, discoveredAt="2026-10-31T23:50"))
        self.assertEqual(item["discoveredAt"], "2026-10-31T23:50:00+08:00")
        self.assertEqual(item["reportedAt"], self.clock.return_value)
        self.assertEqual(item["history"][0]["discoveredAt"], item["discoveredAt"])
        self.clock.return_value = "2026-11-01T01:05:00+08:00"
        started = self.action(item, "start")
        self.assertEqual(started["startedAt"], self.clock.return_value)
        working = self.action(started, "progress", note="虚构进展一")
        self.assertEqual((working["status"], working["result"]), ("reported", ""))
        first = self.action(working, "submit", note="虚构初报", recoveredAt="2026-11-01T00:10")
        self.assertEqual(first["recoverySeconds"], 1200)
        self.assertIsNone(first["elapsedSeconds"])
        self.assertEqual(self.call("stats?status=submitted")["averageRecoverySeconds"], 1200)
        returned = self.action(first, "return", note="更正时刻")
        self.assertIsNone(returned["recoveredAt"])
        self.assertIsNone(returned["recoverySeconds"])
        self.assertEqual(self.call("?recovery=known"), [])
        more = self.action(returned, "progress", note="虚构进展二")
        self.assertEqual((more["status"], more["result"]), ("returned", "虚构初报"))
        self.clock.return_value = "2026-11-01T02:00:00+08:00"
        final = self.action(more, "submit", note="虚构复核记录", recoveredAt="2026-11-01T01:30:00+08:00")
        self.clock.return_value = "2026-11-01T02:45:00+08:00"
        archived = self.action(final, "archive")
        self.assertEqual(archived["startedAt"], started["startedAt"])
        self.assertEqual(archived["archivedAt"], self.clock.return_value)
        self.assertEqual(archived["recoveredAt"], final["recoveredAt"])
        self.assertEqual((archived["recoverySeconds"], archived["elapsedSeconds"]), (6000, 6300))
        self.assertIs(archived["shutdown"], False)
        self.assertEqual(list(devices("S1")), equipment)
        with testkit.transaction(self.db):
            defects.initialize(self.db)
        self.assertEqual(self.call(item["id"], role="manager"), archived)
        events = self.call(item["id"] + "/history", role="reviewer")
        self.assertEqual(events, archived["history"])
        self.assertEqual([e["action"] for e in events],
                         ["report", "start", "progress", "submit", "return", "progress", "submit", "archive"])
        self.assertEqual([(e["note"], e["recoveredAt"], e["recoverySeconds"]) for e in events
                          if e["action"] == "submit"], [
            ("虚构初报", "2026-11-01T00:10:00+08:00", 1200),
            ("虚构复核记录", "2026-11-01T01:30:00+08:00", 6000)])
        stats = self.call("stats?month=2026-11&status=archived&recovery=known")
        self.assertEqual((stats["total"], stats["averageRecoverySeconds"]), (1, 6000))
        self.assertEqual(self.call("?month=2026-10&status=archived"), [])

    def test_missing_recovery_on_resubmit_never_reuses_earlier_time(self):
        item = self.call(body=dict(REPORT, discoveredAt="2026-11-01T00:00", shutdown=True))
        first = self.action(item, "submit", note="初报", recoveredAt="2026-11-01T00:50")
        returned = self.action(first, "return", note="补充核对")
        final = self.action(returned, "submit", note="尚无恢复时间")
        archived = self.action(final, "archive")
        self.assertEqual(archived["history"][1]["recoverySeconds"], 3000)
        self.assertIsNone(archived["history"][3]["recoveredAt"])
        self.assertIsNone(archived["recoveredAt"])
        self.assertIsNone(archived["recoverySeconds"])
        self.assertIsNotNone(archived["archivedAt"])
        self.assertEqual(archived["elapsedSeconds"], 0)
        stats = self.call("stats?shutdown=true&elapsed=known&recovery=unknown")
        self.assertEqual(stats["total"], 1)
        self.assertIsNone(stats["averageRecoverySeconds"])

    def test_missing_discovery_allows_direct_submit_but_no_duration(self):
        old = self.call("demo-S1-D3")
        self.assertIsNone(old["discoveredAt"])
        self.assertIsNone(old["startedAt"])
        result = self.action(old, "submit", note="历史工单补录", recoveredAt="2026-10-30T12:00")
        archived = self.action(result, "archive")
        self.assertEqual(archived["recoveredAt"], "2026-10-30T12:00:00+08:00")
        self.assertIsNone(archived["recoverySeconds"])
        self.assertIsNone(archived["history"][1]["recoverySeconds"])
        self.assertIsNone(self.call("stats")["averageRecoverySeconds"])
        legacy = self.call(body=REPORT)
        submitted = self.action(legacy, "submit", note="沿用原请求")
        self.assertIsNone(submitted["recoveredAt"])
        self.assertIsNone(submitted["startedAt"])

    def test_recovery_drill_down_uses_only_recorded_pairs_including_zero(self):
        start = datetime.fromisoformat("2026-10-30T00:00:00+08:00")
        for duration in (0, 3599, 3600, 86399, 86400):
            item = self.call(body=dict(REPORT, discoveredAt=start.isoformat()))
            recovered = (start + timedelta(seconds=duration)).isoformat()
            result = self.action(item, "submit", note="虚构结果", recoveredAt=recovered)
            self.assertEqual(result["recoverySeconds"], duration)
        self.call(body=dict(REPORT, discoveredAt=None))
        stats = self.call("stats?deviceId=S1-D1")
        self.assertEqual(stats["byRecovery"], {"lt1h": 2, "1to24h": 2, "gte24h": 1, "unknown": 1})
        self.assertEqual(stats["averageRecoverySeconds"], 36000)
        self.assertIsNone(stats["averageElapsedSeconds"])
        for group, count in dict(stats["byRecovery"], known=5).items():
            query = "?deviceId=S1-D1&elapsed=unknown&recovery=" + group
            self.assertEqual(len(self.call(query)), count)
            self.assertEqual(self.call("stats" + query)["total"], count)
        empty = self.call("stats?status=archived&recovery=known")
        self.assertEqual(empty["total"], 0)
        self.assertIsNone(empty["averageRecoverySeconds"])
        self.assertFalse(any(empty["byRecovery"].values()))
        for bad in ("invalid", "", "known&recovery=unknown"):
            self.reject(400, "?recovery=" + bad)
            self.reject(400, "stats?recovery=" + bad)

    def test_invalid_times_and_unrelated_fields_leave_no_partial_events(self):
        bad = ("", False, 0, {}, "2026-10-30", "2026-10-30 09:15", "2026-02-29T00:00",
               "2026-11-01T00:60", "2026-10-31T23:00Z", "2026-11-01T00:15:00+07:00",
               "2026-11-01T01:00:01+08:00")
        before = self.call()
        for value in bad:
            self.reject(400, body=dict(REPORT, discoveredAt=value))
        self.reject(400, body=dict(REPORT, reportedAt=self.clock.return_value))
        self.reject(400, body=dict(REPORT, recoveredAt=self.clock.return_value))
        self.assertEqual(self.call(), before)
        item = self.call(body=dict(REPORT, discoveredAt="2026-11-01T00:00+08:00"))
        path = item["id"] + "/actions"
        submit = dict(action="submit", note="虚构结果", version=1)
        for value in (*bad, "2026-10-31T23:59:59+08:00"):
            self.reject(400, path, dict(submit, recoveredAt=value))
        self.reject(400, path, dict(submit, discoveredAt=self.clock.return_value))
        self.reject(400, path, dict(action="progress", note=" ", version=1))
        for action in ("start", "progress"):
            self.reject(400, path, dict(submit, action=action, recoveredAt=self.clock.return_value))
        self.assertEqual(self.call(item["id"]), item)
        sent = self.action(item, "submit", note="记录", recoveredAt=None)
        self.reject(400, path, dict(action="archive", version=2, recoveredAt=self.clock.return_value),
                    "reviewer")
        self.assertEqual(self.call(item["id"]), sent)

    def test_permissions_version_and_progress_without_start(self):
        item = self.call(body=REPORT)
        path = item["id"] + "/actions"
        for action in ("start", "progress", "submit"):
            payload = dict(action=action, version=1, note="虚构操作")
            for role in ("manager", "reviewer"):
                self.reject(403, path, payload, role)
            self.reject(403, path, payload, sid="S2")
            self.reject(404, "demo-S2-D5/actions", payload)
        first = self.action(item, "progress", note="虚构进展")
        self.assertIsNone(first["startedAt"])
        self.reject(409, path, dict(action="start", version=1))
        started = self.action(first, "start", note="开始处理")
        self.reject(409, path, dict(action="start", version=3))
        self.reject(409, path, dict(action="submit", version=2, note="过期", recoveredAt="2026-10-31T20:00"))
        self.assertEqual(self.call(item["id"]), started)
        submitted = self.action(started, "submit", note="已复核")
        for action in ("start", "progress"):
            self.reject(409, path, dict(action=action, version=submitted["version"], note="待审中"))
        archived = self.action(submitted, "archive")
        for action in ("start", "progress"):
            self.reject(409, path, dict(action=action, version=archived["version"], note="已归档"))
        self.assertEqual(self.call(item["id"]), archived)
        self.assertEqual(self.call("stats?deviceId=S1-D1", role="manager", sid="S2")["total"], 0)

    def test_event_times_rollback_together_with_their_versions(self):
        self.db.begin_write()
        item = defects.handle(self.db, "POST", "S1", [], {}, "operator",
                              dict(REPORT, discoveredAt="2026-10-31T23:58"))
        defects.handle(self.db, "POST", "S1", [item["id"], "actions"], {}, "operator",
                       dict(action="submit", note="虚构结果", version=1, recoveredAt="2026-11-01T00:00"))
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_event_times").fetchone()[0], 2)
        self.db.rollback()
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_event_times").fetchone()[0], 0)
        self.assertEqual(testkit.orphans(self.db), [])
        self.reject(404, item["id"])
