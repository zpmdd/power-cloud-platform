"""用独立内存库、虚构电量和真实站点路由验证报表。"""
import json
import sqlite3
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

import domain
import server
from modules import reports


class ReportsTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        with self.db:
            domain.initialize(self.db)
            reports.initialize(self.db)
        registry = patch.dict(server.REGISTRY, reports=reports)
        registry.start()
        self.addCleanup(registry.stop)

    def request(self, path, role="operator", method="GET", body=None):
        url = urlsplit("/api/stations/" + path)
        result = server.route(self.db, method, url, role, body or {})
        return json.loads(json.dumps(result, allow_nan=False))

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(domain.Problem) as caught:
            self.request(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)

    def test_month_and_annual_match_energy_for_each_station(self):
        for sid in ("S1", "S2"):
            annual = self.request(f"{sid}/reports/annual?year=2026", "manager")
            self.assertEqual((annual["stationId"], annual["year"]), (sid, "2026"))
            self.assertEqual(len(annual["months"]), 12)
            plan = actual = days = 0
            for n, row in enumerate(annual["months"], 1):
                month = f"2026-{n:02d}"
                report = self.request(f"{sid}/reports?month={month}", "manager")
                energy = self.request(f"{sid}/energy?month={month}", "manager")
                self.assertEqual(report["stationId"], sid)
                self.assertEqual(row["month"], month)
                cumulative = row.pop("cumulative")
                self.assertEqual(report, dict(stationId=sid, **row))
                self.assertEqual(row["planKwh"], energy["planKwh"])
                self.assertEqual(row["actualKwh"], sum(d["kwh"] for d in energy["days"]))
                self.assertEqual(row["dayCount"], len(energy["days"]))
                plan += row["planKwh"]
                actual += row["actualKwh"]
                days += row["dayCount"]
                self.assertEqual((cumulative["planKwh"], cumulative["actualKwh"],
                                  cumulative["dayCount"]), (plan, actual, days))
            self.assertEqual(annual["total"], cumulative)
            self.assertEqual(cumulative["deviationKwh"], actual - plan)
            self.assertEqual(cumulative["completionRate"], 98.23)
        self.assertEqual(self.request("S1/reports", "reviewer"), dict(
            stationId="S1", month="2026-11", planKwh=5616000, actualKwh=5459280,
            hasPlan=True, hasData=True, dayCount=30, deviationKwh=-156720,
            completionRate=97.21))

    def test_revision_updates_month_and_later_totals_only(self):
        original = self.request("S1/reports/annual")
        other = self.request("S2/reports/annual", "manager")
        day = self.request("S1/energy")["days"][0]
        delta = 156720
        change = dict(version=day["version"], kwh=day["kwh"] + delta, reason="虚构复核")
        path = "S1/energy/" + day["date"]
        with self.db:
            self.request(path, method="PUT", body=change)
        self.reject(409, path, method="PUT", body=change)
        revised = self.request("S1/reports")
        self.assertEqual((revised["actualKwh"], revised["deviationKwh"],
                          revised["completionRate"]), (5616000, 0, 100))
        annual = self.request("S1/reports/annual")
        self.assertEqual(annual["months"][:10], original["months"][:10])
        self.assertEqual(annual["months"][10]["actualKwh"], revised["actualKwh"])
        self.assertEqual(annual["months"][11]["actualKwh"], original["months"][11]["actualKwh"])
        for n in (10, 11):
            before = original["months"][n]["cumulative"]
            after = annual["months"][n]["cumulative"]
            self.assertEqual(after["planKwh"], before["planKwh"])
            self.assertEqual(after["dayCount"], before["dayCount"])
            for field in ("actualKwh", "deviationKwh"):
                self.assertEqual(after[field], before[field] + delta)
        self.assertEqual(annual["total"], annual["months"][11]["cumulative"])
        self.assertEqual(self.request("S2/reports/annual", "manager"), other)

    def test_missing_zero_and_one_sided_months(self):
        empty = dict(planKwh=0, actualKwh=0, dayCount=0, hasPlan=False, hasData=False,
                     deviationKwh=None, completionRate=None)
        annual = self.request("S1/reports/annual?year=2027")
        self.assertEqual(annual["total"], empty)
        for row in annual["months"]:
            self.assertEqual(row, dict(month=row["month"], cumulative=empty, **empty))

        self.db.executemany("INSERT INTO plans VALUES ('S1', ?, ?)",
                            [("2027-01", 10), ("2027-02", 0), ("2027-03", 10)])
        self.db.executemany("INSERT INTO daily VALUES ('S1', ?, ?, 1)",
                            [("2027-01-01", 0), ("2027-02-01", 8), ("2027-04-01", 9)])
        annual = self.request("S1/reports/annual?year=2027")
        zero, no_target, plan_only, actual_only = annual["months"][:4]
        self.assertTrue(zero["hasData"])
        self.assertEqual((zero["actualKwh"], zero["deviationKwh"], zero["completionRate"]),
                         (0, -10, 0))
        self.assertTrue(no_target["hasPlan"])
        self.assertEqual(no_target["deviationKwh"], 8)
        self.assertIsNone(no_target["completionRate"])
        self.assertTrue(plan_only["hasPlan"])
        self.assertFalse(plan_only["hasData"])
        self.assertFalse(actual_only["hasPlan"])
        self.assertTrue(actual_only["hasData"])
        self.assertEqual((annual["total"]["planKwh"], annual["total"]["actualKwh"]), (20, 17))
        for summary in (plan_only, actual_only, annual["total"]):
            self.assertIsNone(summary["deviationKwh"])
            self.assertIsNone(summary["completionRate"])

    def test_rounding_gap_and_weighted_rate(self):
        self.db.executemany("INSERT INTO plans VALUES ('S1', ?, ?)",
                            [("2028-02", 32), ("2028-04", 100)])
        self.db.executemany("INSERT INTO daily VALUES ('S1', ?, ?, 1)",
                            [("2028-02-29", 1), ("2028-04-01", 199)])
        annual = self.request("S1/reports/annual?year=2028")
        feb, mar, apr = annual["months"][1:4]
        self.assertEqual(feb["completionRate"], 3.13)
        self.assertFalse(mar["hasData"])
        self.assertEqual(mar["cumulative"], feb["cumulative"])
        self.assertEqual(apr["completionRate"], 199)
        self.assertEqual(annual["total"]["completionRate"], 151.52)

    def test_invalid_periods_paths_and_access_scope(self):
        for query in ("month=", "month=2026-1", "month=2026-00", "month=2026-13",
                      "month=2026-10&month=2026-11", "year=2026", "month=2026-11&x=1"):
            self.reject(400, "S1/reports?" + query)
        for query in ("year=", "year=0000", "year=2026-11", "year=2026&year=2026",
                      "year=2026%20", "month=2026-11"):
            self.reject(400, "S1/reports/annual?" + query)
        self.reject(404, "S1/reports/annual/unknown")
        for suffix in ("reports", "reports/annual"):
            for role in ("operator", "reviewer"):
                self.reject(403, "S2/" + suffix, role)
            self.reject(403, "S1/" + suffix, "unknown")
            for method in ("POST", "PUT"):
                self.reject(405, "S1/" + suffix, "manager", method)

    def test_initialization_and_queries_are_read_only(self):
        self.db.execute("PRAGMA query_only = ON")
        self.db.execute("BEGIN")
        reports.initialize(self.db)
        reports.initialize(self.db)
        self.request("S1/reports")
        self.request("S1/reports/annual")
        self.assertTrue(self.db.in_transaction)
