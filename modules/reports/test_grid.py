"""通过站点路由核对上网、下网报表。仅使用内存中的虚构样例。"""
import csv
import io
import sqlite3
import unittest
from urllib.parse import urlsplit

import domain
import server
from modules import metering, reports


class GridReportsTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        with self.db:
            domain.initialize(self.db)
            metering.initialize(self.db)
            reports.initialize(self.db)

    def request(self, path, role="operator", sid="S1", allowed=None, method="GET", body=None):
        return server.route(self.db, method, urlsplit(f"/api/stations/{sid}/{path}"),
                            role, body or {}, allowed_stations=allowed)

    def reject(self, code, path, **kwargs):
        with self.assertRaises(domain.Problem) as caught:
            self.request(path, **kwargs)
        self.assertEqual(caught.exception.status, code, path)
        self.assertTrue(str(caught.exception))

    def download(self, query, sid="S1", role="operator"):
        name, mime, text = self.request("reports/grid/export?" + query, role, sid)
        self.assertTrue(name.startswith(sid + "-grid-") and name.endswith(".csv"))
        self.assertEqual(mime, "text/csv")
        self.assertTrue(text.startswith("\ufeff"))
        header, *rows = csv.reader(io.StringIO(text[1:]))
        self.assertIn("虚构", header[0])
        self.assertTrue(all(row[0] == sid and len(row) == len(header) for row in rows))
        return rows

    def test_unfiltered_matches_metering_and_preserves_generation(self):
        self.db.execute("PRAGMA query_only = ON")
        for sid in ("S1", "S2"):
            for query in ("", "?year=2026&startMonth=11&endMonth=11", "?year=2028&endMonth=02"):
                expected = self.request("metering/annual" + query, "manager", sid)
                self.assertEqual(self.request("reports/grid" + query, "manager", sid), expected)
        month = self.request("reports/grid?startMonth=11&endMonth=11", "reviewer")["months"][0]
        self.assertEqual(month["metrics"]["generation"]["planKwh"], self.request("reports")["planKwh"])
        self.assertEqual(month["metrics"]["export"], dict(
            planKwh=5250000, actualKwh=4597225, dayCount=30, deviationKwh=-652775,
            completionRate=87.57))
        self.assertEqual(month["metrics"]["import"]["actualKwh"], 14536)
        rows = self.download("startMonth=11&endMonth=11&status=all", role="reviewer")
        self.assertEqual(rows[0], ["S1", "2026-11", "5250000", "4597225", "14536", "-652775",
                                   "87.57", "未完成", "30", "30", "30"])
        self.assertEqual(rows[1][1:7], ["合计", *rows[0][2:7]])

    def test_comparable_totals_and_filtered_months(self):
        for month, plan in (("01", 32), ("02", 68), ("03", 0), ("04", 20), ("06", 5)):
            self.request("metering/plans/2028-" + month, method="POST",
                         body=dict(kwh=plan, version=0, reason="虚构上网计划"))
        for day, supplied, received in (("01-01", 1, 0), ("02-29", 99, 10), ("03-01", 7, None),
                                        ("04-01", None, 3), ("05-01", 6, 0), ("06-01", 0, None)):
            self.request("metering/daily/2028-" + day, method="POST",
                         body=dict(exportKwh=supplied, importKwh=received, limited=False,
                                   curtailedKwh=0, version=0, reason="虚构读数"))
        query = "year=2028&startMonth=01&endMonth=07&status="
        all_rows = self.request("reports/grid?" + query + "all")
        self.assertEqual(len(all_rows["months"]), 7)
        # 可比月份 1、2、6 的合计完成率为 100 / 105，其他月份仍各自列出已报电量。
        self.assertEqual(all_rows["total"]["metrics"]["export"], dict(
            planKwh=125, actualKwh=113, dayCount=5, deviationKwh=None, completionRate=95.24))
        self.assertEqual(all_rows["months"][0]["metrics"]["export"]["completionRate"], 3.13)
        self.assertEqual(all_rows["total"]["metrics"]["import"]["actualKwh"], 13)
        for status, indices in (("behind", [0, 5]), ("reached", [1]), ("unknown", [2, 3, 4, 6])):
            result = self.request("reports/grid?" + query + status)
            self.assertEqual(result["months"], [all_rows["months"][i] for i in indices])
            rows = self.download(query + status)
            self.assertEqual([r[1] for r in rows], [m["month"] for m in result["months"]] + ["合计"])
        behind = self.request("reports/grid?" + query + "behind")["total"]
        self.assertEqual(behind["metrics"]["export"], dict(
            planKwh=37, actualKwh=1, dayCount=2, deviationKwh=-36, completionRate=2.70))
        self.assertEqual(behind["metrics"]["import"]["actualKwh"], 0)
        self.assertEqual(behind["calendarDays"], 61)
        self.assertEqual(behind["analysis"], dict(flagDays=2, limitedDays=0, curtailedDays=2,
                                                  curtailedKwh=0, faultLossDays=0, faultLossKwh=None))
        self.assertEqual(self.download(query + "behind")[-1][2:7], ["37", "1", "0", "-36", "2.70"])
        unknown = self.download(query + "unknown")
        self.assertEqual([r[2:7] for r in unknown], [
            ["0", "7", "", "7", ""], ["20", "", "3", "", ""], ["", "6", "0", "", ""],
            ["", "", "", "", ""], ["20", "13", "3", "", ""]])

    def test_no_matches_and_missing_months(self):
        query = "year=2027&status=reached"
        result = self.request("reports/grid?" + query)
        self.assertEqual(result["months"], [])
        self.assertEqual(result["total"]["calendarDays"], 0)
        for metric in result["total"]["metrics"].values():
            self.assertEqual(metric, dict(planKwh=None, actualKwh=None, dayCount=0,
                                          deviationKwh=None, completionRate=None))
        self.assertEqual(self.download(query), [])
        missing = self.request("reports/grid?year=2027&status=unknown")
        self.assertEqual(len(missing["months"]), 12)
        self.assertEqual(missing["total"]["calendarDays"], 365)
        self.assertIsNone(missing["total"]["metrics"]["import"]["actualKwh"])

    def test_latest_versions_and_unrounded_progress(self):
        original = self.request("reports/annual")
        other = self.download("year=2026", "S2", "manager")
        plan = dict(kwh=4597226, version=1, reason="虚构复核")
        daily = dict(exportKwh=188542, version=1, reason="虚构复核")
        self.request("metering/plans/2026-11", method="PUT", body=plan)
        self.reject(409, "metering/plans/2026-11", method="PUT", body=plan)
        query = "startMonth=11&endMonth=11&status="
        row = self.request("reports/grid?" + query + "behind")["months"][0]
        self.assertEqual(row["exportPlanVersion"], 2)
        self.assertEqual(row["metrics"]["export"]["completionRate"], 100)
        self.assertEqual(self.download(query + "behind")[0][5:8], ["-1", "100.00", "未完成"])
        self.request("metering/daily/2026-11-01", method="PUT", body=daily)
        self.reject(409, "metering/daily/2026-11-01", method="PUT", body=daily)
        self.assertEqual(self.download(query + "behind"), [])
        self.assertEqual(self.download(query + "reached")[0][2:8],
                         ["4597226", "4597226", "14536", "0", "100.00", "已完成"])
        self.assertEqual(self.request("reports/annual"), original)
        self.assertEqual(self.download("year=2026", "S2", "manager"), other)

    def test_parameters_roles_and_account_scope_apply_to_downloads_too(self):
        for path in ("reports/grid", "reports/grid/export"):
            for query in ("year=0000", "year=", "startMonth=0", "endMonth=13",
                          "startMonth=11&endMonth=10", "startMonth=1&startMonth=1",
                          "status=", "status=other", "status=behind&status=all", "sid=S2"):
                self.reject(400, path + "?" + query)
            for role in ("operator", "reviewer"):
                self.reject(403, path, sid="S2", role=role)
            self.reject(403, path, sid="S1", role="manager", allowed={"S2"})
            self.request(path, sid="S2", role="manager", allowed={"S2"})
            self.reject(405, path, method="PUT", role="manager")
            self.reject(405, path, method="POST")
        self.reject(404, "reports/grid/export/unknown")
