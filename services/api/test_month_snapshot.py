"""月报与下载按同一站点、月份、版本和日值核对。"""
import unittest
from datetime import date, timedelta
from urllib.parse import urlsplit

import testkit
import domain
import server


class MonthSnapshotTest(unittest.TestCase):
    base = "/api/stations/S1/"
    url = "energy?month=2026-11&includeGeneration=1"

    def setUp(self):
        self.db = testkit.module_db(self)
        domain.initialize(self.db)
        server.REGISTRY["generation"].initialize(self.db)

    def read(self, path, role="manager"):
        return server.route(self.db, "GET", urlsplit(self.base + path), role, {})

    def reject(self, path, status):
        with self.assertRaises(domain.Problem) as raised:
            self.read(path)
        self.assertEqual(raised.exception.status, status)

    def test_legacy_and_enhanced_reports(self):
        raw = self.read("energy?month=2026-11")
        self.assertNotIn("snapshot", raw)
        report = self.read(self.url)
        snapshot = report.pop("snapshot")
        self.assertEqual(report.pop("generation"), self.read("generation?month=2026-11"))
        self.assertEqual(report, raw)
        self.assertEqual(snapshot, self.read(self.url, "operator")["snapshot"])
        basic = self.read("export?month=2026-11")
        self.assertEqual(self.read("export?month=2026-11&snapshot=" + snapshot), basic)
        empty = self.read("energy?month=2028-02&includeGeneration=1")
        self.assertEqual(len(empty["generation"]["missingDates"]), 29)
        self.assertEqual(len(self.read("export?month=2028-02&snapshot=" + empty["snapshot"])[2].splitlines()), 1)

    def test_reverted_reading_still_invalidates_snapshot(self):
        report = self.read(self.url)
        day = report["days"][0]
        for i, change in enumerate((1, 0)):
            domain.revise(self.db, "S1", day["date"], "operator",
                          dict(kwh=day["kwh"] + change, version=day["version"] + i, reason="虚构修订"))
        current = self.read(self.url)
        self.assertEqual(current["actualKwh"], report["actualKwh"])
        self.assertEqual(current["generation"], report["generation"])
        self.assertNotEqual(current["snapshot"], report["snapshot"])
        self.reject("export?month=2026-11&snapshot=" + report["snapshot"], 409)
        self.assertEqual(self.read("export?month=2026-11&snapshot=" + current["snapshot"]),
                         self.read("export?month=2026-11"))

    def test_month_read_is_bounded_when_older_years_are_added(self):
        self.db.executemany("INSERT INTO daily VALUES(?,?,?,1)", [
            ("S1", "2024-03-01", 30), ("S1", "2024-02-29", 0), ("S1", "2024-02-01", 15),
            ("S1", "2024-01-31", 10), ("S2", "2024-02-01", 99),
        ])
        url = "energy?month=2024-02&includeGeneration=1"
        expected = self.read(url)
        self.assertEqual([(d["date"], d["kwh"]) for d in expected["days"]],
                         [("2024-02-01", 15), ("2024-02-29", 0)])
        download = "export?month=2024-02&snapshot=" + expected["snapshot"]
        original = self.read(download)
        self.db.executemany("INSERT INTO daily VALUES('S1',?,1,1)", (
            ((date(2019, 1, 1) + timedelta(days=i)).isoformat(),) for i in range(1800)))
        # 直接看当前 MySQL 会话的读行计数，防止每月查询扫描整站历史。
        def reads():
            result = self.db._query("SHOW SESSION STATUS LIKE 'Handler_read_%'")
            return sum(int(value) for _, value in result)

        before = reads()
        self.assertEqual(self.read(url), expected)
        self.assertEqual(self.read(download), original)
        self.assertLess(reads() - before, 200)

    def test_reject_wrong_parameters_station_and_month(self):
        self.reject(self.url + "&includeGeneration=0", 400)
        for value in ("", "x" * 64, "a" * 63, "a" * 65, "a" * 64 + "&snapshot=" + "b" * 64):
            self.reject("export?snapshot=" + value, 400)
        snapshot = self.read(self.url)["snapshot"]
        self.reject("export?month=2026-12&snapshot=" + snapshot, 409)
        self.base = "/api/stations/S2/"
        self.reject("export?month=2026-11&snapshot=" + snapshot, 409)

    def test_plan_version_participates_even_when_amount_returns(self):
        old = self.read(self.url)
        for i, change in enumerate((1, 0)):
            server.route(self.db, "PUT", urlsplit(self.base + "generation/plans/2026-11"), "operator",
                         dict(kwh=old["planKwh"] + change, version=old["generation"]["planVersion"] + i,
                              reason="虚构变更"))
        current = self.read(self.url)
        self.assertEqual(current["planKwh"], old["planKwh"])
        self.assertEqual(current["days"], old["days"])
        self.reject("export?month=2026-11&snapshot=" + old["snapshot"], 409)
