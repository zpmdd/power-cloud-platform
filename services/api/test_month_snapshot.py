"""月报与下载按同一站点、月份、版本和日值核对。"""
import sqlite3
import unittest
from urllib.parse import urlsplit

import domain
import server


class MonthSnapshotTest(unittest.TestCase):
    base = "/api/stations/S1/"
    url = "energy?month=2026-11&includeGeneration=1"

    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.addCleanup(self.db.close)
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
