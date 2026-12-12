"""在独立虚构库中核对多站电量对照、读事务和版本条件。"""
import sqlite3
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import domain
import server
from modules import generation, metering, reports, sites


MONTH = "year=2026&startMonth=11&endMonth=11"
BOTH = "station=S2&station=S1&" + MONTH


class StationComparisonTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        with self.db:
            domain.initialize(self.db)
            metering.initialize(self.db)

    def read(self, query=BOTH, role="manager", scope=("S1", "S2")):
        return reports.comparison(self.db, parse_qs(query, keep_blank_values=True), role, scope)

    def reject(self, status, query, **kwargs):
        with self.assertRaises(domain.Problem) as error:
            self.read(query, **kwargs)
        self.assertEqual(error.exception.status, status)
        self.assertTrue(str(error.exception))
        if status == 409:
            self.assertIn("刷新", str(error.exception))

    def test_ordered_full_grids_and_normalized_interval_on_legacy_database(self):
        # 旧库未启用站点别名与计划修订历史。对照查询不依赖新增表或补录。
        self.db.execute("PRAGMA query_only=ON")
        query = "station=S2&year=2026&station=S1&endMonth=12&startMonth=01"
        result = self.read(query)
        expected = []
        for sid in ("S2", "S1"):
            station = next(site for site in domain.STATIONS if site["id"] == sid)
            period = parse_qs("year=2026&startMonth=1&endMonth=12&status=all")
            grid = reports.handle(self.db, "GET", sid, ["grid"], period, "manager", {})
            self.assertRegex(grid["snapshot"], r"^[a-f0-9]{64}$")
            self.assertEqual(len(grid["months"]), 12)
            expected.append(dict(stationId=sid, name=station["name"], capacityMW=station["capacityMW"],
                                 owner=sites.station_attributes(sid)["owner"], grid=grid))
        report = dict(year="2026", startMonth=1, endMonth=12, stations=expected)
        self.assertEqual(result, dict(report, snapshot=domain.report_snapshot(report)))
        normalized = "year=2026&startMonth=1&endMonth=12&station=S2&station=S1"
        self.assertEqual(self.read(normalized + "&snapshot=" + result["snapshot"]), result)
        single = self.read("station=S1&" + MONTH, role="operator")
        self.assertEqual(self.read("station=S1&" + MONTH, role="reviewer"), single)
        self.assertEqual(self.read("station=S1&" + MONTH, scope={"S1"}), single)
        self.assertEqual(single["stations"][0]["grid"]["months"], [expected[1]["grid"]["months"][10]])

    def test_reject_entire_scope_before_first_station_read(self):
        with patch.object(reports, "grid_report") as read, patch.object(reports, "station_attributes") as attrs:
            for role in ("operator", "reviewer", "unknown"):
                self.reject(403, "station=S1&station=S2&" + MONTH, role=role)
            self.reject(403, BOTH, scope={"S2"})
            self.reject(403, BOTH + "&snapshot=bad", scope={"S1"})
            self.reject(403, BOTH, scope=[])
            self.reject(403, BOTH + "&station=unknown")
            for stations in ("", "station=&", "station=%20&", "station=S1&station=&", "station=S1&station=S1&"):
                self.reject(400, stations + MONTH)
            read.assert_not_called()
            attrs.assert_not_called()

    def test_mandatory_grid_dates_and_only_known_fields_before_reading_rows(self):
        sql = []
        self.db.set_trace_callback(sql.append)
        for invalid in ("", "startMonth=1&endMonth=12", "year=2026&startMonth=1",
                        "year=2026&endMonth=12", "year=&startMonth=1&endMonth=2",
                        "year=0999&startMonth=1&endMonth=2", "year=2026&startMonth=13&endMonth=1",
                        "year=2026&startMonth=11&endMonth=10", "year=2026&startMonth=01&endMonth=00",
                        MONTH + "&year=2026", MONTH + "&startMonth=11", MONTH + "&endMonth=11",
                        MONTH + "&status=all", MONTH + "&owner=other"):
            with self.subTest(query=invalid):
                self.reject(400, "station=S1&" + invalid)
        self.assertEqual(sql, [])

    def test_snapshot_is_bound_to_exact_order_stations_period_and_grid(self):
        result = self.read()
        token = result["snapshot"]
        for invalid in ("", "A" * 64, "b" * 63, "%20" + token, token + "&snapshot=" + token):
            self.reject(400, BOTH + "&snapshot=" + invalid)
        for changed in ("station=S1&station=S2&" + MONTH, "station=S1&" + MONTH,
                        BOTH.replace("2026", "2027"), BOTH.replace("startMonth=11", "startMonth=10"),
                        BOTH.replace("endMonth=11", "endMonth=12")):
            self.reject(409, changed + "&snapshot=" + token)
        self.reject(409, BOTH + "&snapshot=" + result["stations"][0]["grid"]["snapshot"])

    def test_owner_is_from_station_attributes_without_alias(self):
        sites.initialize(self.db)
        before = self.read()
        sites.handle(self.db, "PUT", "S1", [], {}, "operator", dict(
            version=1, ownerAlias="展示别名（虚构）", description="虚构档案说明", status="active"))
        query = BOTH + "&snapshot=" + before["snapshot"]
        self.assertEqual(self.read(query), before)
        with patch.object(reports, "station_attributes", return_value={"owner": "其他业主（虚构）"}):
            self.reject(409, query)
        with patch.dict(domain.STATIONS[0], capacityMW=1):
            self.reject(409, query)

    def test_single_month_preserves_real_zero_and_missing_data(self):
        self.db.execute("INSERT INTO daily VALUES('S1','2028-02-29',0,1)")
        metering.handle(self.db, "POST", "S1", ["daily", "2028-02-29"], {}, "operator",
                        dict(version=0, exportKwh=0, reason="虚构实报零"))
        query = "station=S1&station=S2&year=2028&startMonth=2&endMonth=02"
        first, second = self.read(query)["stations"]
        for site, actual, count in ((first, 0, 1), (second, None, 0)):
            row, = site["grid"]["months"]
            self.assertEqual((row["month"], row["calendarDays"]), ("2028-02", 29))
            for kind in ("generation", "export"):
                metric = row["metrics"][kind]
                self.assertEqual((metric["planKwh"], metric["actualKwh"], metric["dayCount"],
                                  metric["completionRate"]), (None, actual, count, None))

    def test_restored_readings_and_plans_change_only_relevant_snapshots(self):
        generation.initialize(self.db)
        other = "station=S2&" + MONTH
        different_month = BOTH.replace("11", "10")
        unchanged = {query: self.read(query) for query in (other, different_month)}
        for path, field, value in (
            ("energy/2026-11-09", "kwh", 224832),
            ("metering/daily/2026-11-09", "importKwh", 554),
            ("generation/plans/2026-11", "kwh", 5616000),
            ("metering/plans/2026-11", "kwh", 5250000),
        ):
            with self.subTest(path=path), self.db:
                before = self.read()
                url = urlsplit("/api/stations/S1/" + path)
                for version, kwh in ((1, value + 1), (2, value)):
                    server.route(self.db, "PUT", url, "operator",
                                 {field: kwh, "version": version, "reason": "虚构修订复核"})
                self.reject(409, BOTH + "&snapshot=" + before["snapshot"])
                current = self.read()
                self.assertEqual(current["stations"][0], before["stations"][0])
                first, last = (data["stations"][1]["grid"] for data in (before, current))
                self.assertEqual(first["total"], last["total"])
                self.assertNotEqual(first["snapshot"], last["snapshot"])
                self.assertEqual(self.read(BOTH + "&snapshot=" + current["snapshot"]), current)
                for query, expected in unchanged.items():
                    self.assertEqual(self.read(query + "&snapshot=" + expected["snapshot"]), expected)

    def test_reuses_callers_read_transaction_once_per_selected_station(self):
        self.db.execute("PRAGMA query_only=ON")
        self.db.execute("BEGIN")
        query = parse_qs(BOTH)
        before = {key: values.copy() for key, values in query.items()}
        with patch.object(reports, "grid_report", wraps=reports.grid_report) as read:
            reports.comparison(self.db, query, "manager", {"S1", "S2"})
        self.assertEqual([call.args[:2] for call in read.call_args_list], [(self.db, "S2"), (self.db, "S1")])
        self.assertEqual(query, before)
        self.assertTrue(self.db.in_transaction)
