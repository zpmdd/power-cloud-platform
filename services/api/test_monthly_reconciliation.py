"""从实际 HTTP 核验同一月份的来源范围、缺报、版本前提和两种身份模式。"""
import unittest

import test_accounts_http


MONTH = "year=2026&startMonth=11&endMonth=11&status=all"
BASE = "stations/S1/reports/grid"


class ReconciliationHTTP(unittest.TestCase):
    setUp = test_accounts_http.AccountServerTest.setUp
    start = test_accounts_http.AccountServerTest.start
    request = test_accounts_http.AccountServerTest.request
    login = test_accounts_http.AccountServerTest.login

    def as_operator(self, path, **options):
        return self.request(path, headers={"X-Demo-Role": "operator"}, **options)

    def test_single_snapshot_matches_the_original_sources(self):
        self.start(local=False)
        grid = self.as_operator(BASE + "?" + MONTH)
        path = BASE + "/reconciliation?" + MONTH + "&snapshot=" + grid["snapshot"]
        data = self.as_operator(path)
        self.assertEqual((data["stationId"], data["month"]), ("S1", "2026-11"))
        self.assertRegex(data["asOf"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$")
        self.assertRegex(data["snapshot"], r"^[a-f0-9]{64}$")
        self.assertEqual(data["gridSnapshot"], grid["snapshot"])
        self.assertEqual(data["firstPlans"], {"generation": 5616000, "export": 5250000})
        self.assertEqual(data["meter"], self.as_operator("stations/S1/metering?month=2026-11"))
        self.assertEqual(data["generation"], self.as_operator("stations/S1/generation?month=2026-11"))
        report = self.as_operator("stations/S1/defects/stats/report?month=2026-11")
        self.assertTrue(report["items"])
        fields = ("stationId", "id", "version", "reportedAt", "lostKwh")
        self.assertEqual(data["defects"], dict(stationId="S1", snapshot=report["snapshot"],
                                               stats=dict(stationId="S1", total=len(report["items"])),
                                               items=[{k: t[k] for k in fields} for t in report["items"]]))
        self.assertEqual(self.as_operator(path)["snapshot"], data["snapshot"])
        self.as_operator("stations/S1/energy/2026-11-01", method="PUT",
                  body=dict(version=1, kwh=245203, reason="虚构更正"))
        self.assertIn("刷新", self.as_operator(path, status=409)["error"])
        updated = self.as_operator(BASE + "?" + MONTH)
        current = self.as_operator(path.replace(grid["snapshot"], updated["snapshot"]))
        self.assertEqual(current["meter"]["metrics"]["generation"]["actualKwh"], 5459299)
        self.assertNotEqual(data["snapshot"], current["snapshot"])

    def test_empty_leap_month_and_filter_without_results(self):
        self.start(local=False)
        period = "year=2028&startMonth=02&endMonth=2&status=unknown"
        grid = self.as_operator(BASE + "?" + period)
        path = BASE + "/reconciliation?" + period + "&snapshot=" + grid["snapshot"]
        data = self.as_operator(path)
        self.assertEqual(data["meter"]["calendarDays"], 29)
        self.assertEqual(data["meter"]["days"], [])
        self.assertEqual(data["generation"]["planVersion"], 0)
        self.assertIsNone(data["generation"]["planKwh"])
        self.assertEqual(len(data["generation"]["missingDates"]), 29)
        self.assertEqual(data["defects"]["items"], [])
        self.assertEqual(data["defects"]["stats"]["total"], 0)
        rejected = period.replace("unknown", "behind")
        empty = self.as_operator(BASE + "?" + rejected)
        self.assertEqual(empty["months"], [])
        self.as_operator(BASE + "/reconciliation?" + rejected + "&snapshot=" + empty["snapshot"], status=400)

    def test_invalid_or_stale_query_is_not_substituted(self):
        self.start(local=False)
        version = self.as_operator(BASE + "?" + MONTH)["snapshot"]
        base = BASE + "/reconciliation?"
        query = MONTH + "&snapshot=" + version
        for invalid in (MONTH, MONTH + "&snapshot=", MONTH + "&snapshot=abc", query + "&snapshot=" + version,
                        query + "&year=2026", query + "&extra=1", query.replace("endMonth=11", "endMonth=12"),
                        query.replace("status=all&", ""), query.replace("startMonth=11", "startMonth=")):
            with self.subTest(invalid=invalid):
                self.as_operator(base + invalid, status=400)
        self.as_operator(base + query.replace("all", "behind"), status=409)
        self.as_operator(base + query, method="POST", body={}, status=405)
        self.as_operator(base.replace("/S1/", "/S2/") + query, status=403)

    def test_account_scope_applies_before_reconciling_other_stations(self):
        self.start()
        token = self.login("manager", "S2")
        base = BASE.replace("/S1/", "/S2/")
        version = self.request(base + "?" + MONTH, token)["snapshot"]
        path = base + "/reconciliation?" + MONTH + "&snapshot=" + version
        self.request(path, status=401)
        self.request(path.replace("/S2/", "/S1/"), token, status=403)
        report = self.request(path, token)
        for key in ("generation", "defects", "meter"):
            self.assertEqual(report[key]["stationId"], "S2")
        self.assertEqual(report["meter"]["metrics"]["generation"]["actualKwh"], 4094460)
        self.assertEqual(report["firstPlans"]["export"], 3921183)
        self.assertEqual(report["firstPlans"]["generation"], report["generation"]["planKwh"])
