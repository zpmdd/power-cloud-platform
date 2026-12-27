"""通过站点路由核对上网、下网报表。仅使用内存中的虚构样例。"""
import csv
import io
import unittest
from urllib.parse import urlsplit

import testkit
import domain
import server
from modules import defects, generation, metering, reports


class GridReportsTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        with testkit.transaction(self.db):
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
        return str(caught.exception)

    def download(self, query, sid="S1", role="operator"):
        name, mime, text = self.request("reports/grid/export?" + query, role, sid)
        self.assertTrue(name.startswith(sid + "-grid-") and name.endswith(".csv"))
        self.assertEqual(mime, "text/csv")
        self.assertTrue(text.startswith("\ufeff"))
        header, *rows = csv.reader(io.StringIO(text[1:]))
        self.assertIn("虚构", header[0])
        self.assertTrue(all(row[0] == sid and len(row) == len(header) for row in rows))
        return rows

    def test_grid_tenths_month_year_reconciliation_and_export(self):
        generation.initialize(self.db)
        defects.initialize(self.db)
        for month, plan in (("01", 16), ("02", 4)):
            self.request("metering/plans/2031-" + month, method="POST",
                         body=dict(version=0, kwh=plan, reason="虚构上网计划"))
        for day, supplied, received in (("01-01", 0.1, 0.1), ("01-02", 0.2, 0.8), ("02-01", 0.2, 0.2)):
            self.request("metering/daily/2031-" + day, method="POST",
                         body=dict(version=0, exportKwh=supplied, importKwh=received, reason="虚构表计"))

        month = "year=2031&startMonth=1&endMonth=1&status=all"
        token = self.request("reports/grid?" + month)["snapshot"]
        result = self.request(f"reports/grid/reconciliation?{month}&snapshot={token}")
        self.assertEqual(result["meter"], self.request("metering?month=2031-01"))
        self.assertEqual(result["meter"]["metrics"]["export"], dict(
            planKwh=16, actualKwh=0.3, dayCount=2, deviationKwh=-15.7, completionRate=1.88))

        query = "year=2031&startMonth=1&endMonth=2"
        annual = self.request("metering/annual?" + query)
        grid = self.request("reports/grid?" + query)
        self.assertEqual(grid["total"], annual["total"])
        self.assertEqual(grid["total"]["metrics"]["import"]["actualKwh"], 1.1)
        path = urlsplit("/api/reports/comparison?station=S1&statistics=1&" + query)
        compared = server.route(self.db, "GET", path, "operator", {})
        self.assertEqual(compared["stations"][0]["grid"], grid)
        filtered = query + "&status=behind"
        report = self.request("reports/grid?" + filtered)
        self.assertEqual(report["total"], grid["total"])
        rows = self.download(filtered + "&snapshot=" + report["snapshot"])
        self.assertEqual([r[2:7] for r in rows], [
            ["16", "0.3", "0.9", "-15.7", "1.88"], ["4", "0.2", "0.2", "-3.8", "5.00"],
            ["20", "0.5", "1.1", "-19.5", "2.50"]])

    def test_unfiltered_matches_metering_and_preserves_generation(self):
        testkit.read_only(self.db)
        for sid in ("S1", "S2"):
            for query in ("", "?year=2026&startMonth=11&endMonth=11", "?year=2028&endMonth=02"):
                expected = self.request("metering/annual" + query, "manager", sid)
                result = self.request("reports/grid" + query, "manager", sid)
                self.assertRegex(result.pop("snapshot"), r"^[a-f0-9]{64}$")
                self.assertEqual(result, expected)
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

    def test_snapshot_normalizes_period_and_preserves_existing_endpoints(self):
        for path in ("reports", "reports/annual", "metering/annual"):
            self.assertNotIn("snapshot", self.request(path))
        report = self.request("reports/grid")
        query = "status=all&endMonth=12&year=2026&startMonth=01"
        self.assertEqual(report, self.request("reports/grid?" + query, "manager"))
        token = report["snapshot"]
        self.assertEqual(self.download(query), self.download("snapshot=" + token, role="reviewer"))
        # 旧库中已有的计划按初版处理，建立空历史表不会使原快照失效。
        generation.initialize(self.db)
        self.assertEqual(self.request("reports/grid"), report)
        for value in ("", "0" * 63, "0" * 65, "F" * 64, "g" * 64, token + "&snapshot=" + token):
            self.reject(400, "reports/grid/export?snapshot=" + value)
        self.reject(400, "reports/grid?snapshot=" + token)
        self.reject(400, "reports/grid/export?status=invalid&snapshot=" + token)
        self.reject(403, "reports/grid/export?snapshot=" + token, sid="S2")
        self.reject(403, "reports/grid/export?snapshot=" + token, role="manager", allowed={"S2"})

    def test_empty_snapshot_identifies_station_and_full_filter(self):
        query = "year=2027&startMonth=1&endMonth=2&status=behind"
        token = self.request("reports/grid?" + query)["snapshot"]
        pinned = query + "&snapshot=" + token
        self.assertEqual(self.download(pinned), [])
        self.reject(409, "reports/grid/export?" + pinned, sid="S2", role="manager")
        for before, after in (("2027", "2028"), ("startMonth=1", "startMonth=2"),
                              ("endMonth=2", "endMonth=3"), ("behind", "reached")):
            other = query.replace(before, after)
            self.reject(409, f"reports/grid/export?{other}&snapshot={token}")

    def test_stale_download_after_month_leaves_filter_and_refresh(self):
        query = "startMonth=11&endMonth=11&status=behind"
        report = self.request("reports/grid?" + query)
        pinned = query + "&snapshot=" + report["snapshot"]
        self.assertEqual(len(self.download(pinned)), 2)
        self.request("metering/daily/2026-11-09", method="PUT",
                     body=dict(version=1, exportKwh=844667, reason="虚构上网修订"))
        self.assertIn("刷新", self.reject(409, "reports/grid/export?" + pinned))
        refreshed = self.request("reports/grid?" + query)
        self.assertEqual(refreshed["months"], [])
        self.assertEqual(self.download(query + "&snapshot=" + refreshed["snapshot"]), [])
        self.assertEqual(self.download(query), [])

    def test_snapshot_covers_unselected_months_but_not_other_stations_or_dates(self):
        query = "startMonth=10&endMonth=11&status=reached"
        report = self.request("reports/grid?" + query)
        self.assertEqual(report["months"], [])
        other = self.request("reports/grid?" + query, "manager", "S2")
        self.request("metering/daily/2026-12-01", method="PUT",
                     body=dict(version=1, importKwh=11, reason="虚构范围外修订"))
        self.assertEqual(self.request("reports/grid?" + query), report)
        self.request("metering/daily/2026-10-01", method="PUT",
                     body=dict(version=1, importKwh=11, reason="虚构未入选月修订"))
        self.assertEqual(self.request("reports/grid?" + query)["months"], [])
        self.reject(409, "reports/grid/export?" + query + "&snapshot=" + report["snapshot"])
        self.assertEqual(self.request("reports/grid?" + query, "manager", "S2"), other)

    def test_snapshot_covers_legacy_values_even_without_a_version_change(self):
        # 两份旧库的初版号可能相同，且该月都未达到上网计划。
        query = "startMonth=11&endMonth=11&status=reached"
        for change in (
            "UPDATE plans SET kwh=kwh+1 WHERE station='S1' AND month='2026-11'",
            "UPDATE daily SET kwh=kwh+1 WHERE station='S1' AND day='2026-11-01'",
            "UPDATE metering_plans SET kwh=kwh+1 WHERE station='S1' AND period='2026-11'",
            "UPDATE metering_daily SET importKwh=1 WHERE station='S1' AND period='2026-11-01'",
        ):
            before = self.request("reports/grid?" + query)
            self.assertEqual(before["months"], [])
            self.assertEqual(self.db.execute(change).rowcount, 1)
            self.reject(409, "reports/grid/export?" + query + "&snapshot=" + before["snapshot"])

    def test_restoring_each_reading_and_plan_still_invalidates_snapshot(self):
        generation.initialize(self.db)
        query = "startMonth=11&endMonth=11"
        for path, field, value in (
            ("energy/2026-11-09", "kwh", 224832),
            ("metering/daily/2026-11-09", "importKwh", 554),
            ("generation/plans/2026-11", "kwh", 5616000),
            ("metering/plans/2026-11", "kwh", 5250000),
        ):
            with self.subTest(path=path):
                original = self.request("reports/grid?" + query)
                rows = self.download(query)
                for version, kwh in ((1, value + 1), (2, value)):
                    self.request(path, method="PUT",
                                 body={field: kwh, "version": version, "reason": "虚构复核"})
                current = self.request("reports/grid?" + query)
                self.assertEqual(original["total"], current["total"])
                self.assertEqual(rows, self.download(query + "&snapshot=" + current["snapshot"]))
                self.reject(409, "reports/grid/export?" + query + "&snapshot=" + original["snapshot"])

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
