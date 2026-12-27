"""在虚构隔离库中通过实际站点路由验收多口径电量。"""
import csv
import io
import json
import unittest
from decimal import Decimal
from unittest.mock import patch
from urllib.parse import urlsplit

import testkit
import domain
import server
from modules import metering, reports


class MeteringTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        with testkit.transaction(self.db):
            domain.initialize(self.db)
            metering.initialize(self.db)
        registry = patch.dict(server.REGISTRY, metering=metering, reports=reports)
        registry.start()
        self.addCleanup(registry.stop)

    def request(self, path="metering", method="GET", body=None, role="operator", sid="S1"):
        url = urlsplit(f"/api/stations/{sid}/{path}")
        result = server.route(self.db, method, url, role, body or {})
        return json.loads(json.dumps(result, allow_nan=False))

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(domain.Problem) as error:
            self.request(*args, **kwargs)
        self.assertEqual(error.exception.status, status)
        self.assertTrue(str(error.exception))

    def test_annual_plans_list_keeps_latest_versions_and_zero(self):
        path = "metering/annual-plans"
        plan = "metering/plans/2031-03"
        self.request(plan, "POST", dict(version=0, kwh=120, reason="虚构年度安排"))
        self.request(plan, "PUT", dict(version=1, kwh=0, reason="虚构月计划修订"))
        self.request(path + "/2026/generation/note", "PUT", dict(version=0, note="虚构发电安排"))
        self.request(path + "/2031/export/note", "PUT", dict(version=0, note="虚构上网安排"))
        self.request(path + "/2031/export/note", "PUT", dict(version=1, note="虚构修订说明"))

        result = self.request(path)
        self.assertEqual(set(result), {"stationId", "years"})
        self.assertEqual(result["stationId"], "S1")
        self.assertEqual([row["year"] for row in result["years"]], ["2031", "2026"])
        latest, prior = result["years"]
        self.assertEqual(latest["total"]["metrics"],
                         {"generation": {"planKwh": None}, "export": {"planKwh": 0}})
        self.assertEqual(latest["months"][2]["exportPlanVersion"], 2)
        self.assertEqual(latest["planNotes"]["export"], dict(version=2, note="虚构修订说明"))
        self.assertEqual(prior["planNotes"]["generation"], dict(version=1, note="虚构发电安排"))

        def plans_only(row):
            return {kind: dict(planKwh=row["metrics"][kind]["planKwh"]) for kind in ("generation", "export")}

        for listed in result["years"]:
            year = listed["year"]
            annual = self.request(path + "/" + year)
            monthly = [dict(month=f"{year}-{number:02}", exportPlanVersion=row["exportPlanVersion"],
                            metrics=plans_only(row)) for number, row in enumerate(annual["months"], 1)]
            self.assertEqual(len(monthly), 12)
            self.assertEqual(listed, dict(stationId="S1", year=year, months=monthly,
                                          total=dict(metrics=plans_only(annual["total"])),
                                          planNotes=annual["planNotes"]))

    def test_annual_note_keeps_generation_and_export_separate(self):
        path = "metering/annual-plans/2026"
        previous = self.request(path)["planNotes"]
        text = "虚构说明，按年核对"
        self.request(path + "/generation/note", "PUT", dict(version=previous["generation"]["version"], note=text))
        saved = self.request(path)["planNotes"]
        self.assertEqual(saved["generation"], dict(note=text, version=previous["generation"]["version"] + 1))
        self.assertEqual(saved["export"], previous["export"])

    def export(self, month="2026-11", unit="kwh", sid="S1", role="operator"):
        name, mime, text = self.request(
            f"metering/daily/export?month={month}&unit={unit}", sid=sid, role=role)
        self.assertEqual((name, mime), (f"{sid}-{month}-daily-{unit}.csv", "text/csv"))
        self.assertTrue(text.startswith("\ufeff"))
        header, *rows = csv.reader(io.StringIO(text[1:]))
        self.assertIn("虚构", header[0])
        self.assertEqual(len(header), 11)
        self.assertTrue(all(len(row) == len(header) and row[0] == sid for row in rows))
        return rows

    def test_grid_tenths_revision_history_and_csv(self):
        path = "metering/daily/2031-01-01"
        first = self.request(path, "POST", dict(version=0, exportKwh=0.1, importKwh=0.2, reason="虚构初报"))
        self.assertEqual((first["exportKwh"], first["importKwh"]), (0.1, 0.2))
        self.assertNotIn("details", first)
        query = "startDate=2031-01-01&endDate=2031-01-01"
        initial = self.request("metering/daily?" + query)
        self.assertEqual(initial["days"], [self.request(path)["day"]])
        self.assertEqual(self.export("2031-01")[0][3:5], ["0.1", "0.2"])
        pinned = f"metering/daily/export?{query}&unit=wan&snapshot={initial['snapshot']}"
        _, saved = csv.reader(io.StringIO(self.request(pinned)[2]))
        self.assertEqual(saved[3:5], ["0.00001", "0.00002"])

        details = dict(weather="虚构晴天")
        second = self.request(path, "PUT", dict(version=1, importKwh=0, details=details, reason="虚构下网复核"))
        self.assertEqual((second["exportKwh"], second["importKwh"], second["details"]), (0.1, 0, details))
        self.request(path, "PUT", dict(version=2, exportKwh=4, importKwh=None, reason="虚构修订"))
        current = self.request(path)
        history = current["sources"]["independent"]["history"]
        self.assertEqual(history, self.request(path + "/history"))
        self.assertEqual([h["version"] for h in history], [1, 2, 3])
        self.assertEqual([h["before"] for h in history], [None, history[0]["after"], history[1]["after"]])
        self.assertEqual([(h["after"]["exportKwh"], h["after"]["importKwh"]) for h in history],
                         [(0.1, 0.2), (0.1, 0), (4, None)])
        self.assertEqual([h["after"].get("details") for h in history], [None, details, details])
        self.assertIs(type(current["day"]["exportKwh"]), int)
        updated = self.request("metering/daily?" + query)
        self.assertEqual(updated["days"], [current["day"]])
        self.assertNotEqual(updated["snapshot"], initial["snapshot"])

    def test_detail_and_export_match_both_sources_after_revisions(self):
        path = "metering/daily/2026-11-09"
        before = self.request(path)
        self.assertEqual(before["day"], self.request()["days"][8])
        self.assertEqual(before["sources"], {
            "generation": dict(name="发电日报", history=[]),
            "independent": dict(name="独立电量日报", history=[])})
        self.assertEqual(self.export()[8][5], "")
        other = self.export(sid="S2", role="manager")
        energy = self.request("energy/2026-11-09", "PUT", dict(version=1, kwh=0, reason="虚构发电复核"))
        update = dict(version=1, exportKwh=1, auxiliaryKwh=0, reason="虚构表计复核")
        self.request(path, "PUT", update)
        self.reject(409, path, "PUT", update)
        self.request(path, "PUT", dict(version=2, faultLossKwh=77, reason="复核独立损失"))
        testkit.read_only(self.db)
        detail = self.request(path, role="reviewer")
        self.assertEqual(detail["stationId"], "S1")
        self.assertEqual(detail["day"], self.request()["days"][8])
        generation = detail["sources"]["generation"]["history"]
        self.assertEqual(len(generation), 1)
        self.assertEqual(generation[0]["before"], {"generationKwh": before["day"]["generationKwh"]})
        self.assertEqual(generation[0]["after"], {"generationKwh": 0})
        self.assertEqual(generation[0]["reason"], "虚构发电复核")
        self.assertEqual(generation[0]["version"], 2)
        independent = detail["sources"]["independent"]["history"]
        self.assertEqual(independent, self.request(path + "/history"))
        self.assertEqual([entry["version"] for entry in independent], [2, 3])
        self.assertEqual(self.request("energy"), energy)
        self.assertEqual(self.request(path, sid="S2", role="manager")["sources"], before["sources"])
        self.assertEqual(self.export(sid="S2", role="manager"), other)
        rows = self.export(role="reviewer")
        scaled = self.export(unit="wan")
        self.assertEqual(len(rows), 30)
        self.assertEqual(len(scaled), 30)
        for day, row, wan in zip(self.request()["days"], rows, scaled):
            self.assertEqual(row[1], day["date"])
            self.assertEqual(wan[1], day["date"])
            self.assertEqual(row[6], "限电" if day["limited"] else "未限电")
            self.assertEqual(row[9:], [str(day["generationVersion"]), str(day["version"])])
            for index, field in ((2, "generationKwh"), (3, "exportKwh"), (4, "importKwh"),
                                 (5, "auxiliaryKwh"), (7, "curtailedKwh"), (8, "faultLossKwh")):
                self.assertEqual(int(row[index]), day[field])
                self.assertEqual(Decimal(wan[index]) * 10000, day[field])
        self.assertEqual(scaled[8][2:4], ["0.0000", "0.0001"])
        self.assertEqual(rows[8][9:], ["2", "3"])

    def test_detail_empty_and_partial_days(self):
        self.reject(404, "metering/daily/2028-02-29")
        self.assertEqual(self.export("2028-02"), [])
        self.request("metering/daily/2028-02-29", "POST", dict(version=0, importKwh=0, reason="虚构补录"))
        partial = self.request("metering/daily/2028-02-29")
        self.assertIsNone(partial["sources"]["generation"])
        self.assertIsNone(partial["day"]["generationKwh"])
        self.assertIsNone(partial["sources"]["independent"]["history"][0]["before"])
        self.assertEqual(self.export("2028-02"), [["S1", "2028-02-29", "", "", "0", "", "", "", "", "", "1"]])
        # 隔离库模拟已有发电日报，但同日未录入独立电量。
        self.db.execute("DELETE FROM metering_daily WHERE station='S1' AND period='2026-11-01'")
        only = self.request("metering/daily/2026-11-01")
        self.assertIsNone(only["sources"]["independent"])
        self.assertIsNone(only["day"]["limited"])
        self.assertEqual(only["day"]["generationKwh"], self.request("energy")["days"][0]["kwh"])
        self.assertEqual(self.export()[0][3:], ["", "", "", "", "", "", "1", ""])

    def test_detail_and_export_validate_scope_dates_and_methods(self):
        for path in ("metering/daily/2026-11-01", "metering/daily/export"):
            for role in ("operator", "reviewer"):
                self.reject(403, path, role=role, sid="S2")
            with self.assertRaises(domain.Problem) as error:
                server.route(self.db, "GET", urlsplit("/api/stations/S1/" + path),
                             "manager", {}, allowed_stations={"S2"})
            self.assertEqual(error.exception.status, 403)
        for suffix in ("2026-02-29", "2026-11-1", "2026-11-01?month=2026-11",
                       "export?month=2026-00", "export?month=2026-10&month=2026-11",
                       "export?unit=unknown", "export?unit=wan&unit=kwh", "export?sid=S2"):
            self.reject(400, "metering/daily/" + suffix)
        self.reject(405, "metering/daily/export", "POST")
        self.reject(405, "metering/daily/export", "PUT")

    def test_daily_range_matches_months_and_filters_latest_versions(self):
        start, end = "2026-11-30", "2026-12-01"
        query = f"?startDate={start}&endDate={end}"
        daily = "metering/daily"
        other = self.request(daily + query, role="manager", sid="S2")
        self.request("energy/" + start, "PUT", dict(version=1, kwh=0, reason="虚构发电复核"))
        change = dict(version=1, limited=True, curtailedKwh=0, reason="虚构限电复核")
        self.request(daily + "/" + start, "PUT", change)
        self.reject(409, daily + "/" + start, "PUT", change)
        self.request(daily + "/" + start, "PUT", dict(version=2, exportKwh=1, reason="虚构上网复核"))
        testkit.read_only(self.db)
        expected = [self.request()["days"][-1], self.request("metering?month=2026-12")["days"][0]]
        report = self.request(daily + query, role="reviewer")
        self.assertRegex(report.pop("snapshot"), r"^[0-9a-f]{64}$")
        self.assertEqual(report, dict(stationId="S1", startDate=start, endDate=end, days=expected))
        self.assertEqual(self.request(daily + query, role="manager", sid="S2"), other)
        self.assertEqual([d["date"] for d in other["days"]], [start, end])
        self.assertNotEqual(expected[0]["generationKwh"], other["days"][0]["generationKwh"])
        for flag, days in (("all", expected), ("true", expected[:1]), ("false", expected[1:]), ("null", [])):
            params = query if flag == "all" else query + "&curtailed=" + flag
            with self.subTest(flag=flag):
                self.assertEqual(self.request(daily + params)["days"], days)
                name, mime, text = self.request(daily + "/export" + params + "&unit=wan", role="reviewer")
                self.assertEqual((name, mime), (f"S1-{start}-{end}-daily-{flag}-wan.csv", "text/csv"))
                header, *rows = csv.reader(io.StringIO(text))
                self.assertTrue(header[0].startswith("\ufeff"))
                self.assertIn("万 kWh", header[2])
                self.assertEqual([r[1] for r in rows], [d["date"] for d in days])
                for row, day in zip(rows, days):
                    self.assertEqual(row[6], "限电" if day["limited"] else "未限电")
                    self.assertEqual(row[9:], [str(day["generationVersion"]), str(day["version"])])
                if flag == "true":
                    self.assertEqual(rows[0][2:4], ["0.0000", "0.0001"])
                    self.assertEqual(rows[0][7], "0.0000")
                    self.assertEqual(rows[0][9:], ["2", "3"])

    def test_daily_range_crosses_year_and_keeps_unknown_distinct_from_false(self):
        # 模拟历史库仅有发电日报，另一天仅有独立读数，中间无日报。
        self.db.execute("INSERT INTO daily VALUES ('S1', '2027-01-01', 0, 1)")
        self.request("metering/daily/2027-01-03", "POST",
                     dict(version=0, importKwh=0, curtailedKwh=5, reason="虚构独立补录"))
        query = "?startDate=2026-12-31&endDate=2027-01-03"
        records = self.request("metering/daily" + query)["days"]
        self.assertEqual([r["date"] for r in records], ["2026-12-31", "2027-01-01", "2027-01-03"])
        self.assertEqual(self.request("metering/daily" + query + "&curtailed=false")["days"], records[:1])
        filtered = query + "&curtailed=null"
        self.assertEqual(self.request("metering/daily" + filtered)["days"], records[1:])
        for row in records[1:]:
            self.assertIsNone(row["limited"])
            self.assertEqual(row, self.request("metering/daily/" + row["date"])["day"])
        _, _, text = self.request("metering/daily/export" + filtered)
        header, *rows = csv.reader(io.StringIO(text))
        self.assertEqual(header[2], "发电量（kWh）")
        self.assertEqual(rows, [["S1", "2027-01-01", "0", "", "", "", "", "", "", "1", ""],
                                ["S1", "2027-01-03", "", "", "0", "", "", "5", "", "", "1"]])

    def test_daily_range_empty_leap_day_and_legacy_exports(self):
        daily = "metering/daily"
        export = daily + "/export"
        self.assertEqual(self.request(export), self.request(export + "?month=2026-11&unit=kwh"))
        self.assertEqual(self.request(export + "?unit=wan"), self.request(export + "?month=2026-11&unit=wan"))
        self.assertEqual(self.request(export + "?month=2026-11")[2],
                         self.request(export + "?startDate=2026-11-01&endDate=2026-11-30")[2])
        empty = "?startDate=9999-12-31&endDate=9999-12-31"
        self.assertEqual(self.request(daily + empty)["days"], [])
        self.assertEqual(len(self.request(export + empty)[2].splitlines()), 1)
        self.request(daily + "/2028-02-29", "POST", dict(version=0, limited=False, reason="虚构状态"))
        one = self.request(daily + "?startDate=2028-02-29&endDate=2028-02-29")
        year = self.request(daily + "?startDate=2028-01-01&endDate=2028-12-31")
        self.assertEqual([d["date"] for d in year["days"]], ["2028-02-29"])
        self.assertEqual(one["days"], year["days"])

    def test_snapshot_ties_download_to_station_and_selection_not_units(self):
        month = "month=2026-11"
        dates = "startDate=2026-11-01&endDate=2026-11-30"
        export = "metering/daily/export?"
        monthly = self.request(role="manager")
        span = self.request("metering/daily?" + dates)
        self.assertEqual(monthly["days"], span["days"])
        self.assertNotEqual(monthly["snapshot"], span["snapshot"])
        self.assertEqual(monthly, self.request("metering?" + month, role="reviewer"))
        self.assertEqual(span, self.request("metering/daily?endDate=2026-11-30&startDate=2026-11-01"))
        self.assertEqual(self.request(export + "snapshot=" + monthly["snapshot"]), self.request(export + month))
        self.assertNotIn("snapshot", self.request("metering/annual"))
        self.assertNotIn("snapshot", self.request("metering/daily/2026-11-09"))
        testkit.read_only(self.db)
        for params, report, other in ((month, monthly, span), (dates, span, monthly)):
            base = export + params
            token = report["snapshot"]
            checked = base + "&snapshot=" + token
            for unit in ("wan", "kwh"):
                self.assertEqual(self.request(checked + "&unit=" + unit, role="reviewer"),
                                 self.request(base + "&unit=" + unit))
            self.reject(409, base + "&snapshot=" + other["snapshot"])
            self.reject(409, checked, sid="S2", role="manager")
            self.reject(403, checked, sid="S2")
            self.reject(403, base + "&snapshot=bad", sid="S2", role="reviewer")
            for invalid in ("", "0" * 63, "0" * 65, "A" * 64, "g" * 64, token + "&snapshot=" + token):
                self.reject(400, base + "&snapshot=" + invalid)
            with self.assertRaises(domain.Problem) as denied:
                server.route(self.db, "GET", urlsplit("/api/stations/S1/" + checked), "manager", {}, ["S2"])
            self.assertEqual(denied.exception.status, 403)
        for path in ("metering?", "metering/annual?", "metering/daily?" + dates + "&"):
            self.reject(400, path + "snapshot=" + monthly["snapshot"])

    def test_download_rejects_both_revisions_even_after_values_are_restored(self):
        date = "2026-11-09"
        dates = f"startDate={date}&endDate={date}&curtailed=false"
        queries = (("metering", "month=2026-11"), ("metering/daily?" + dates, dates))
        export = "metering/daily/export?"
        other = self.request("metering?month=2026-12")
        outside = self.request("metering/daily?startDate=2026-11-10&endDate=2026-11-30")
        previous = [self.request(path, role="manager") for path, _ in queries]
        original = previous[1]["days"][0]
        for path, version, patch in (
            ("energy/", 1, dict(kwh=0)), ("energy/", 2, dict(kwh=original["generationKwh"])),
            ("metering/daily/", 1, dict(limited=True, auxiliaryKwh=0)),
            ("metering/daily/", 2, dict(limited=False, auxiliaryKwh=None)),
        ):
            if version == 1:
                before_change = [report["snapshot"] for report in previous]
            self.request(path + date, "PUT", dict(version=version, reason="虚构日报复核", **patch))
            for i, (query, params) in enumerate(queries):
                checked = export + params + "&snapshot="
                self.reject(409, checked + previous[i]["snapshot"], role="manager")
                if version == 2:
                    self.reject(409, checked + before_change[i], role="manager")
                current = self.request(query, role="manager")
                self.assertNotEqual(previous[i]["snapshot"], current["snapshot"])
                self.assertEqual(self.request(checked + current["snapshot"]), self.request(export + params))
                previous[i] = current
            self.assertEqual(len(previous[1]["days"]), 0 if patch.get("limited") else 1)
        self.assertEqual(previous[1]["days"], [dict(original, generationVersion=3, version=3)])
        self.assertEqual(previous[0]["days"][8], previous[1]["days"][0])
        self.assertEqual(other, self.request("metering?month=2026-12"))
        self.assertEqual(outside, self.request("metering/daily?startDate=2026-11-10&endDate=2026-11-30"))

    def test_empty_snapshots_and_missing_sides_are_distinct_from_zero(self):
        daily = "metering/daily"
        dates = "startDate=2028-02-29&endDate=2028-02-29"
        flags = ("", "&curtailed=null", "&curtailed=false", "&curtailed=true")
        snapshots = [self.request(daily + "?" + dates + flag)["snapshot"] for flag in flags]
        self.assertEqual(len(set(snapshots)), len(flags))
        empty = self.request("metering?month=2028-02")["snapshot"]
        self.assertNotEqual(empty, self.request("metering?month=2028-03")["snapshot"])
        self.assertNotEqual(empty, self.request("metering?month=2028-02", sid="S2", role="manager")["snapshot"])
        checked = daily + "/export?" + dates + "&snapshot=" + snapshots[0]
        self.assertEqual(len(self.request(checked)[2].splitlines()), 1)
        self.reject(409, checked + "&curtailed=null")
        self.reject(409, checked.replace("startDate=2028-02-29", "startDate=2028-02-28"))
        self.reject(409, daily + "/export?month=2028-03&snapshot=" + empty)
        self.request(daily + "/2028-02-29", "POST", dict(version=0, importKwh=0, reason="虚构实报零"))
        self.reject(409, checked)
        self.reject(409, daily + "/export?month=2028-02&snapshot=" + empty)
        # 此日限电状态仍未知，原筛选与当前均无命中，区间内已有新报的读数。
        self.reject(409, daily + "/export?" + dates + "&curtailed=false&snapshot=" + snapshots[2])
        row = self.request(daily + "?" + dates + "&curtailed=null")["days"][0]
        self.assertEqual((row["generationKwh"], row["generationVersion"], row["importKwh"], row["version"]),
                         (None, None, 0, 1))

    def test_period_versions_keep_only_current_versions_in_order_and_in_scope(self):
        self.request("metering/daily/2027-01-31", "POST", dict(version=0, importKwh=0, reason="虚构实报零"))
        self.db.execute("INSERT INTO daily VALUES ('S1', '2027-01-01', 0, 1)")
        self.request("energy/2026-12-31", "PUT", dict(version=1, kwh=0, reason="虚构发电修订"))
        self.request("metering/daily/2026-12-31", "PUT", dict(version=1, exportKwh=0, reason="虚构上网修订"))
        testkit.read_only(self.db)
        rows = metering.period_versions(self.db, "S1", "2026-12", "2027-01")
        self.assertEqual(rows, json.loads(json.dumps(rows)))
        self.assertEqual(len(rows), 33)
        self.assertEqual(rows[0], dict(date="2026-12-01", generationVersion=1, version=1))
        self.assertEqual(rows[-3:], [
            dict(date="2026-12-31", generationVersion=2, version=2),
            dict(date="2027-01-01", generationVersion=1, version=None),
            dict(date="2027-01-31", generationVersion=None, version=1)])
        self.assertEqual(metering.period_versions(self.db, "S1", "2027-01", "2027-01"), rows[-2:])
        self.assertEqual(metering.period_versions(self.db, "S2", "2027-01", "2027-01"), [])
        for first, last in (("2026-13", "2027-01"), ("2027-01", "2026-12"), ("2026-1", "2026-02")):
            with self.assertRaises(domain.Problem) as invalid:
                metering.period_versions(self.db, "S1", first, last)
            self.assertEqual(invalid.exception.status, 400)

    def test_daily_range_rejects_mixed_or_invalid_queries_and_wrong_scope(self):
        query = "startDate=2026-11-30&endDate=2026-12-01"
        for path in ("metering/daily?", "metering/daily/export?"):
            for bad in ("endDate=2026-12-01", "startDate=2026-11-30", "curtailed=null",
                        "startDate=&endDate=2026-12-01", "startDate=2026-11-30&endDate=",
                        "startDate=2026-02-29&endDate=2026-03-01", "startDate=2026-11-30&endDate=2026-12-1",
                        "startDate=2028-01-01&endDate=2029-01-01", "startDate=2026-12-01&endDate=2026-11-30",
                        query + "&month=2026-11", "month=2026-11&curtailed=false", query + "&curtailed=",
                        query + "&curtailed=all", query + "&curtailed=false&curtailed=true",
                        query + "&startDate=2026-11-30", query + "&endDate=2026-12-01", query + "&sid=S2"):
                with self.subTest(path=path, bad=bad):
                    self.reject(400, path + bad)
            for role in ("operator", "reviewer"):
                self.reject(403, path + query, role=role, sid="S2")
            url = urlsplit("/api/stations/S1/" + path + query)
            with self.assertRaises(domain.Problem) as error:
                server.route(self.db, "GET", url, "manager", {}, allowed_stations={"S2"})
            self.assertEqual(error.exception.status, 403)
            for method in ("POST", "PUT"):
                self.reject(405, path + query, method)
        for suffix in ("", "?month=2026-11", "?" + query + "&unit=kwh"):
            self.reject(400, "metering/daily" + suffix)
        for suffix in ("&unit=bad", "&unit=kwh&unit=wan"):
            self.reject(400, "metering/daily/export?" + query + suffix)

    def test_generation_matches_existing_reports_and_live_revision(self):
        for sid in ("S1", "S2"):
            year = self.request("metering/annual", role="manager", sid=sid)
            existing = self.request("reports/annual", role="manager", sid=sid)
            self.assertEqual(len(year["months"]), 12)
            for index, row in enumerate(year["months"]):
                month = f"2026-{index+1:02}"
                self.assertEqual(row["month"], month)
                result = self.request("metering?month=" + month, role="manager", sid=sid)
                self.assertRegex(result.pop("snapshot"), r"^[0-9a-f]{64}$")
                self.assertEqual(row, {k: v for k, v in result.items() if k not in ("stationId", "days")})
                energy = self.request("energy?month=" + month, role="manager", sid=sid)
                self.assertEqual(energy["days"], [
                    dict(date=d["date"], kwh=d["generationKwh"], version=d["generationVersion"])
                    for d in result["days"]])
                previous = existing["months"][index]
                for key, value in row["metrics"]["generation"].items():
                    if key == "planKwh" and not previous["hasPlan"]:
                        self.assertIsNone(value)
                    elif key == "actualKwh" and not previous["hasData"]:
                        self.assertIsNone(value)
                    else:
                        self.assertEqual(previous[key], value)
            for key, value in year["total"]["metrics"]["generation"].items():
                self.assertEqual(existing["total"][key], value)
        before = self.request()
        day = before["days"][0]
        change = dict(version=1, reason="虚构核对", kwh=day["generationKwh"] + 19)
        self.request("energy/" + day["date"], "PUT", change)
        after = self.request()
        self.assertEqual(after["days"][0]["generationVersion"], 2)
        self.assertEqual(after["metrics"]["generation"]["actualKwh"], 5459299)
        self.assertEqual(self.request("metering/annual")["total"]["metrics"]["generation"]["actualKwh"],
                         16917187)
        self.assertEqual(len(self.request("energy/" + day["date"] + "/history")), 1)
        self.assertEqual(self.request("metering/daily/" + day["date"] + "/history"), [])
        for kind in ("export", "import", "auxiliary"):
            self.assertEqual(before["metrics"][kind], after["metrics"][kind])
        self.assertEqual(before["analysis"], after["analysis"])

    def test_zero_plan_excludes_only_that_month_from_annual_rate(self):
        before = self.request("metering/annual")
        self.request("metering/plans/2026-11", "PUT",
                     dict(version=1, kwh=0, reason="虚构零计划复核"))
        annual = self.request("metering/annual")
        self.assertIsNone(annual["months"][10]["metrics"]["export"]["completionRate"])
        # 仅十月、十二月的 10107954 kWh 参与比率，十一月的实绩仍计入全年电量。
        self.assertEqual(annual["total"]["metrics"]["export"], dict(
            planKwh=10810451, actualKwh=14705179, dayCount=92,
            deviationKwh=3894728, completionRate=93.50))
        for kind in ("generation", "import", "auxiliary"):
            self.assertEqual(annual["total"]["metrics"][kind], before["total"]["metrics"][kind])
        self.assertEqual(annual, {k: v for k, v in self.request("reports/grid").items() if k != "snapshot"})

    def test_annual_rates_pair_months_by_metric_and_keep_reported_zero(self):
        self.db.executemany("INSERT INTO plans VALUES ('S1', ?, ?)",
                            [("2028-01", 24), ("2028-02", 8), ("2028-03", 0), ("2028-04", 10)])
        self.db.executemany("INSERT INTO daily VALUES ('S1', ?, ?, 1)",
                            [("2028-01-01", 1), ("2028-02-29", 0), ("2028-03-01", 9), ("2028-05-01", 4)])
        self.request("metering/plans/2028-03", "POST", dict(version=0, kwh=5, reason="虚构上网计划"))
        self.request("metering/daily/2028-03-01", "POST", dict(version=0, exportKwh=6, reason="虚构实报"))
        self.request("metering/daily/2028-05-01", "POST", dict(version=0, exportKwh=2, reason="虚构实报"))

        path = "metering/annual?year=2028"
        annual = self.request(path)
        totals = annual["total"]["metrics"]
        # 发电只有一、二月可比，按 1 / (24 + 8) 计算并在最后一步四舍五入。上网只有三月可比。
        self.assertEqual(totals["generation"], dict(
            planKwh=42, actualKwh=14, dayCount=4, deviationKwh=None, completionRate=3.13))
        self.assertEqual(totals["export"], dict(
            planKwh=5, actualKwh=8, dayCount=2, deviationKwh=None, completionRate=120))
        self.assertEqual(annual, {k: v for k, v in self.request("reports/grid?year=2028").items() if k != "snapshot"})
        zero = self.request(path + "&startMonth=2&endMonth=2")
        self.assertEqual(zero["total"]["metrics"]["generation"]["completionRate"], 0)
        missing = self.request(path + "&startMonth=3&endMonth=5")
        self.assertEqual(missing["total"]["metrics"]["generation"], dict(
            planKwh=10, actualKwh=13, dayCount=2, deviationKwh=None, completionRate=None))

    def test_annual_sums_and_distinct_missing_zero_readings(self):
        result = self.request()
        self.assertEqual(len({day["date"] for day in result["days"]}), 30)
        self.assertEqual(result["days"][0]["importKwh"], 0)
        self.assertIsNone(result["days"][8]["auxiliaryKwh"])
        self.assertEqual(result["metrics"]["import"]["dayCount"], 30)
        self.assertEqual(result["metrics"]["auxiliary"]["dayCount"], 29)
        self.assertEqual(result["analysis"]["limitedDays"], 3)
        for field in ("curtailedKwh", "faultLossKwh"):
            self.assertEqual(result["analysis"][field], sum(day[field] for day in result["days"]))
        annual = self.request("metering/annual")
        window = self.request("metering/annual?year=2026&startMonth=10&endMonth=12")
        self.assertEqual(len(window["months"]), 3)
        self.assertEqual(window["total"]["calendarDays"], 92)
        self.assertEqual(window["total"]["metrics"], annual["total"]["metrics"])
        for kind, metric in annual["total"]["metrics"].items():
            values = []
            for row in window["months"]:
                days = self.request("metering?month=" + row["month"])["days"]
                values.extend(day[kind + "Kwh"] for day in days if day[kind + "Kwh"] is not None)
            self.assertEqual(metric["dayCount"], len(values))
            self.assertEqual(metric["actualKwh"], sum(values))
            if kind in ("import", "auxiliary"):
                for field in ("planKwh", "deviationKwh", "completionRate"):
                    self.assertIsNone(metric[field])
        empty = self.request("metering?month=2026-09")
        self.assertEqual(empty["days"], [])
        self.assertIsNone(empty["analysis"]["limitedDays"])
        for item in empty["metrics"].values():
            self.assertEqual(item, dict(actualKwh=None, planKwh=None, dayCount=0,
                                        deviationKwh=None, completionRate=None))

    def test_revise_readings_independently_and_replay_history(self):
        path = "metering/daily/2026-11-01"
        before = self.request()
        other = self.request(role="manager", sid="S2")
        original = self.request("energy")
        old = before["days"][0]
        change = dict(version=1, reason="  虚构校正  ", exportKwh=1, auxiliaryKwh=None)
        revised = self.request(path, "PUT", change)
        self.assertEqual(revised["version"], 2)
        self.assertIsNone(revised["auxiliaryKwh"])
        self.assertEqual(revised["importKwh"], 0)
        self.reject(409, path, "PUT", change)
        self.request(path, "PUT", dict(version=2, reason="虚构补录", limited=True, importKwh=7,
                                       faultLossKwh=0, curtailedKwh=13))
        after = self.request()
        self.assertEqual(len(after["days"]), 30)
        self.assertEqual(after["days"][0]["version"], 3)
        self.assertEqual(after["metrics"]["export"]["actualKwh"],
                         before["metrics"]["export"]["actualKwh"] - old["exportKwh"] + 1)
        self.assertEqual(after["metrics"]["import"]["actualKwh"], before["metrics"]["import"]["actualKwh"] + 7)
        self.assertEqual(after["metrics"]["auxiliary"]["dayCount"], 28)
        self.assertEqual(after["analysis"]["limitedDays"], 4)
        self.assertEqual(after["analysis"]["curtailedKwh"], before["analysis"]["curtailedKwh"] + 13)
        self.assertEqual(self.request("energy"), original)
        self.assertEqual(self.request(role="manager", sid="S2"), other)
        self.assertEqual(self.request(path + "/history", role="manager", sid="S2"), [])
        history = self.request(path + "/history", role="reviewer")
        self.assertEqual([h["version"] for h in history], [2, 3])
        self.assertEqual(history[0]["before"]["exportKwh"], old["exportKwh"])
        self.assertEqual(history[0]["after"], history[1]["before"])
        self.assertEqual(history[1]["after"]["importKwh"], 7)
        self.assertEqual(history[0]["role"], "operator")
        self.assertEqual(history[0]["reason"], "虚构校正")
        self.assertTrue(history[0]["at"].endswith("+08:00"))

    def test_plan_versions_and_unchanged_generation(self):
        path = "metering/plans/2026-11"
        original = self.request("reports/annual")
        before = self.request("metering/annual")
        actual = before["months"][10]["metrics"]["export"]["actualKwh"]
        change = dict(version=1, reason="虚构计划调整", kwh=actual)
        self.request(path, "PUT", change)
        self.reject(409, path, "PUT", change)
        after = self.request("metering/annual")
        exported = after["months"][10]["metrics"]["export"]
        self.assertEqual(exported["completionRate"], 100)
        self.assertEqual(exported["deviationKwh"], 0)
        self.assertEqual(after["months"][10]["exportPlanVersion"], 2)
        self.assertEqual(after["months"][9], before["months"][9])
        self.assertEqual(after["months"][11], before["months"][11])
        self.assertEqual(after["total"]["metrics"]["export"]["planKwh"],
                         before["total"]["metrics"]["export"]["planKwh"] - 5250000 + actual)
        self.assertEqual(self.request("reports/annual"), original)
        self.assertEqual(self.request(path + "/history")[0]["before"], {"kwh": 5250000})
        self.assertEqual(self.request(path + "/history")[0]["after"], {"kwh": actual})
        self.assertEqual(self.request(path + "/history", role="manager", sid="S2"), [])

    def test_add_leap_day_zero_plan_and_unpaired_months(self):
        path = "metering/daily/2028-02-29"
        new = dict(version=0, reason="虚构补报", exportKwh=1, auxiliaryKwh=0, limited=False)
        self.reject(404, path, "PUT", new)
        self.reject(404, path + "/history")
        self.request(path, "POST", new)
        self.reject(409, path, "POST", new)
        self.assertIsNone(self.request(path + "/history")[0]["before"])
        result = self.request("metering?month=2028-02")
        self.assertEqual(result["calendarDays"], 29)
        self.assertIsNone(result["days"][0]["generationKwh"])
        self.assertEqual(result["analysis"]["limitedDays"], 0)
        self.assertIsNone(result["analysis"]["curtailedKwh"])
        self.assertEqual(result["metrics"]["auxiliary"]["actualKwh"], 0)
        self.assertIsNone(result["metrics"]["import"]["actualKwh"])
        self.request("metering/plans/2028-01", "POST", dict(version=0, reason="独立计划", kwh=11))
        annual = self.request("metering/annual?year=2028")
        self.assertEqual(annual["total"]["metrics"]["export"], dict(
            planKwh=11, actualKwh=1, dayCount=1, deviationKwh=None, completionRate=None))
        plan_path = "metering/plans/2028-02"
        self.request(plan_path, "POST", dict(version=0, reason="虚构计划", kwh=32))
        self.assertEqual(self.request("metering?month=2028-02")["metrics"]["export"]["completionRate"], 3.13)
        self.request(plan_path, "PUT", dict(version=1, reason="零计划", kwh=0))
        zero = self.request("metering?month=2028-02")["metrics"]["export"]
        self.assertEqual(zero["planKwh"], 0)
        self.assertEqual(zero["deviationKwh"], 1)
        self.assertIsNone(zero["completionRate"])
        self.assertIsNone(self.request("metering/annual?year=2027")["total"]["metrics"]["export"]["actualKwh"])

    def test_reinitialization_rollback_and_original_table_protection(self):
        before = self.request()
        self.db.begin_write()
        with testkit.trace(self.db) as commands:
            self.request("metering/daily/2026-11-01", "PUT", dict(version=1, reason="虚构复核", exportKwh=0))
            self.request("metering/plans/2026-11", "PUT", dict(version=1, reason="虚构复核", kwh=0))
            changed = self.request()
            metering.initialize(self.db)
            metering.initialize(self.db)
        for sql in commands:
            self.assertNotRegex(sql, r"(?i)^(?:INSERT INTO|UPDATE|DELETE FROM)\s+(?:daily|plans|revisions|tasks)\b")
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(changed, self.request())
        self.db.rollback()
        self.assertEqual(before, self.request())

    def test_roles_and_station_scope(self):
        for path in ("metering", "metering/annual", "metering/daily/2026-11-01/history",
                     "metering/plans/2026-11/history"):
            for role in ("operator", "reviewer"):
                self.reject(403, path, role=role, sid="S2")
            self.reject(403, path, role="unknown")
            self.request(path, role="reviewer")
            self.request(path, role="manager", sid="S2")
        for path in ("metering/daily/2026-11-01", "metering/plans/2026-11"):
            for method in ("PUT", "POST"):
                for role in ("reviewer", "manager"):
                    self.reject(403, path, method, role=role)
                self.reject(403, path, method, sid="S2")
        self.reject(405, "metering/annual", "PUT")
        self.reject(405, "metering/daily/2026-11-01/history", "POST")
        self.reject(404, "metering/generation/2026-11", "PUT")

    def test_invalid_inputs_have_no_side_effects(self):
        for suffix in ("?month=2026-9", "?month=2026-13", "?month=", "?month=2026-11&month=2026-10",
                       "?year=2026", "/annual?year=0000", "/annual?startMonth=05&endMonth=4",
                       "/annual?endMonth=13", "/annual?startMonth=0", "/daily/2026-02-29/history",
                       "/plans/2026-13/history", "/daily/2026-11-01/history?x=1"):
            self.reject(400, "metering" + suffix)
        original = self.request()
        path = "metering/daily/2026-11-01"
        base = dict(version=1, reason="虚构核对", importKwh=12)
        for patch_values in (dict(generationKwh=10), dict(station="S2"), dict(reason=" "), dict(version=True),
                             dict(version=1.0), dict(version=-1), dict(reason="文" * 1001), dict(limited=1),
                             dict(limited="0"), dict(importKwh=0)):
            self.reject(400, path, "PUT", {**base, **patch_values})
        for bad in (1.55, True, -1, 10**9 + 1, "1", {}, []):
            self.reject(400, path, "PUT", dict(base, importKwh=bad))
            self.reject(400, "metering/plans/2026-11", "PUT", dict(version=1, reason="核对", kwh=bad))
        self.reject(400, "metering/plans/2026-11", "PUT", dict(version=1, reason="核对", kwh=None))
        self.reject(400, "metering/daily/2027-01-01", "POST", dict(version=0, reason="空记录", exportKwh=None))
        self.assertEqual(self.request(), original)
        self.assertEqual(self.request(path + "/history"), [])


if __name__ == "__main__":
    unittest.main()
