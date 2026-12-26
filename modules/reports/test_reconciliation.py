"""独立虚构库中以第二个连接插入修订，验证逐日核对不会拼接两个时点。"""
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

import database
import testkit
import domain
import server
from modules import aerial, defects, imagery, metering
from modules.imagery.test_imagery import batch, register, step


PERIOD = "year=2026&startMonth=11&endMonth=11&status=all"


class MonthlySourcesTest(unittest.TestCase):
    def setUp(self):
        config = testkit.fresh(self)
        with database.session(config, "demo", prepare=True) as db:
            server.initialize_business(db)
        self.reader = testkit.attached(self, config)
        self.writer = testkit.attached(self, config, write=True)
        self.version = self.get("?" + PERIOD)["snapshot"]

    def get(self, suffix):
        path = urlsplit("/api/stations/S1/reports/grid" + suffix)
        with self.reader.read_snapshot():
            return server.route(self.reader, "GET", path, "operator", {})

    def read(self, version=None):
        return self.get("/reconciliation?" + PERIOD + "&snapshot=" + (version or self.version))

    def test_one_daily_read_per_grid_request(self):
        with testkit.transaction(self.writer, write=True):
            self.writer.executemany("INSERT INTO daily(station,day,kwh,version) VALUES('S1',?,?,1)",
                                    [("2028-02-29", 0), ("2028-03-01", 17)])
            self.writer.execute("""
                INSERT INTO metering_daily(station,period,exportKwh,version)
                VALUES('S1','2028-02-01',0,1)
            """)
        query = "?year=2028&startMonth=2&endMonth=2&status=unknown"
        version = self.get(query)["snapshot"]
        pinned = query + "&snapshot=" + version
        for path in (query, "/export" + pinned, "/reconciliation" + pinned):
            with self.subTest(path=path.split("?")[0]):
                with testkit.trace(self.reader) as sql:
                    result = self.get(path)
                self.assertEqual(sum("FROM daily " in s and "kwh" in s for s in sql), 1)
                self.assertEqual(sum("FROM metering_daily " in s for s in sql), 1)
                if path.startswith("/reconciliation"):
                    with self.reader.read_snapshot():
                        meter = metering.handle(self.reader, "GET", "S1", [], {"month": ["2028-02"]}, "operator", {})
                    self.assertEqual(result["meter"], meter)
                    self.assertEqual([(r["date"], r["generationKwh"], r["exportKwh"]) for r in meter["days"]],
                                     [("2028-02-01", None, 0), ("2028-02-29", 0, None)])

        # 数值未变也必须重新读取新版本，不能复用上一次请求的日报。
        with testkit.transaction(self.writer, write=True):
            self.writer.execute("UPDATE daily SET version=2 WHERE station='S1' AND day='2028-02-29'")
        with self.assertRaises(domain.Problem) as stale:
            self.get("/reconciliation" + pinned)
        self.assertEqual(stale.exception.status, 409)
        self.assertNotEqual(self.get(query)["snapshot"], version)

    def test_survey_without_loss_reopens_the_daily_comparison_only_in_its_station(self):
        period = "year=2028&startMonth=2&endMonth=2&status=all"
        stamp = "2028-02-29T17:30:00+08:00"

        def send(path, body, role="operator"):
            with testkit.transaction(self.writer, write=True):
                return server.route(self.writer, "POST", urlsplit("/api/stations/S1/" + path), role, body)

        def read(sid):
            base = f"/api/stations/{sid}/reports/grid"
            role = "manager"
            with self.reader.read_snapshot():
                grid = server.route(self.reader, "GET", urlsplit(base + "?" + period), role, {})
            target = urlsplit(base + "/reconciliation?" + period + "&snapshot=" + grid["snapshot"])
            with self.reader.read_snapshot():
                return server.route(self.reader, "GET", target, role, {})

        def review(finding):
            task = register(send, finding)
            def record(path, body, role="operator"):
                return send(path, dict(body, requestId=finding + "-" + body["requestId"]), role)
            key = record("imagery", batch(task))["id"]
            path = "imagery/" + key
            record(path + "/actions", step(1, "interpret"))
            record(path + "/recapture", batch(task, 2))
            record(path + "/actions", step(3, "compare", finding))
            approved = record(path + "/actions", step(4, "approve"), "reviewer")
            self.assertEqual(approved, record(path + "/actions", step(4, "approve"), "reviewer"))
            return approved["defectId"]

        second = read("S2")
        with patch.object(aerial, "now", return_value=stamp), patch.object(imagery, "now", return_value=stamp), \
                patch.object(defects, "now", return_value=stamp):
            send("metering/daily/2028-02-29", dict(version=0, reason="虚构损失对照", faultLossKwh=8))
            for loss in (2, 3):
                send("defects", dict(deviceId="S1-D1", categoryId="INV-TEMP", lostKwh=loss,
                                     description=f"虚构普通报缺 {loss}"))
            before = read("S1")
            daily = before["meter"]["days"][-1]
            self.assertEqual((daily["date"], daily["faultLossKwh"]), ("2028-02-29", 8))
            self.assertEqual(daily["faultLossKwh"] - sum(r["lostKwh"] for r in before["defects"]["items"]), 3)
            self.assertIsNone(review("clear"))
            self.assertEqual(read("S1")["snapshot"], before["snapshot"])
            new_id = review("abnormal")
        after = read("S1")
        self.assertEqual(after["gridSnapshot"], before["gridSnapshot"])
        self.assertNotEqual(after["snapshot"], before["snapshot"])
        self.assertEqual(after["defects"]["stats"]["total"], 3)
        amounts = {r["id"]: r["lostKwh"] for r in after["defects"]["items"]}
        self.assertIsNone(amounts.pop(new_id))
        self.assertEqual(sorted(amounts.values()), [2, 3])
        self.assertEqual(read("S2")["snapshot"], second["snapshot"])

    def test_writer_commits_between_sources(self):
        baseline = self.read()
        monthly_report = metering.monthly_report
        changed = []

        def update_after_grid(sid, row, days):
            self.assertTrue(self.reader.in_transaction)
            with testkit.transaction(self.writer, write=True) as writer:
                changed.append(writer.execute("""
                    UPDATE daily SET kwh=kwh+17, version=version+1
                    WHERE station='S1' AND day='2026-11-01'
                """).rowcount)
                changed.append(writer.execute("""
                    UPDATE plans SET kwh=kwh+19 WHERE station='S1' AND month='2026-11'
                """).rowcount)
                changed.append(writer.execute("""
                    UPDATE defects_records SET lostKwh=COALESCE(lostKwh,0)+7, version=version+1
                    WHERE stationId='S1' AND reportedAt LIKE '2026-11-%'
                """).rowcount)
            return monthly_report(sid, row, days)

        with patch.object(metering, "monthly_report", update_after_grid):
            same = self.read()
        self.assertEqual(changed[:2], [1, 1])
        self.assertGreater(changed[2], 0)
        for name in ("gridSnapshot", "meter", "generation", "firstPlans", "defects", "snapshot"):
            self.assertEqual(same[name], baseline[name], name)
        self.assertFalse(self.reader.in_transaction)
        with self.assertRaises(domain.Problem) as error:
            self.read()
        self.assertEqual(error.exception.status, 409)
        self.assertFalse(self.reader.in_transaction)
        current = self.read(self.get("?" + PERIOD)["snapshot"])
        self.assertEqual(current["meter"]["metrics"]["generation"]["actualKwh"], 5459280 + 17)
        self.assertEqual(current["generation"]["planKwh"], baseline["generation"]["planKwh"] + 19)
        self.assertNotEqual(current["defects"]["snapshot"], baseline["defects"]["snapshot"])
        self.assertNotEqual(current["snapshot"], baseline["snapshot"])

    def revise(self, source, version, value, month="2026-11"):
        path = urlsplit(f"/api/stations/S1/{source}/plans/{month}")
        method = "POST" if source == "metering" and version == 0 else "PUT"
        with testkit.transaction(self.writer, write=True):
            server.route(self.writer, method, path, "operator",
                         dict(version=version, kwh=value, reason="虚构计划修订依据"))

    def test_first_plan_uses_same_month_and_includes_seeded_versions(self):
        origin = {"generation": 5616000, "export": 5250000}
        self.assertEqual(self.read()["firstPlans"], origin)
        for source in ("generation", "metering"):
            self.revise(source, 1, 0)
            self.revise(source, 2, 90000)
        with self.assertRaises(domain.Problem) as conflict:
            self.read()
        self.assertEqual(conflict.exception.status, 409)
        result = self.read(self.get("?" + PERIOD)["snapshot"])
        self.assertEqual(result["firstPlans"], origin)
        self.assertEqual(result["generation"]["planKwh"], 90000)
        self.assertEqual(result["meter"]["metrics"]["export"]["planKwh"], 90000)
        self.assertNotIn("虚构计划修订依据", str(result))

    def test_missing_new_zero_and_revised_plan(self):
        period = "year=2028&startMonth=2&endMonth=2&status=all"

        def origins():
            snap = self.get("?" + period)["snapshot"]
            return self.get("/reconciliation?" + period + "&snapshot=" + snap)["firstPlans"]

        self.assertEqual(origins(), {"generation": None, "export": None})
        self.revise("generation", 0, 0, "2028-02")
        self.revise("metering", 0, 100000, "2028-02")
        self.revise("generation", 1, 500, "2028-02")
        self.revise("metering", 1, 90000, "2028-02")
        self.assertEqual(origins(), {"generation": 0, "export": 100000})

    def test_incomplete_history_only_suppresses_affected_comparison(self):
        for source in ("generation", "metering"):
            self.revise(source, 1, 1500)
            self.revise(source, 2, 1800)
        grid = self.get("?" + PERIOD)["snapshot"]
        first = self.read(grid)
        with testkit.transaction(self.writer, write=True):
            self.writer.execute("DELETE FROM metering_plans WHERE station='S1' AND period='2026-11' AND version=2")
        second = self.read(grid)
        self.assertEqual(second["firstPlans"], {"generation": 5616000, "export": None})
        self.assertNotEqual(first["snapshot"], second["snapshot"])
        with testkit.transaction(self.writer, write=True):
            self.writer.execute("UPDATE generation_history SET beforeKwh=19 WHERE station='S1' AND period='2026-11' AND version=3")
        third = self.read(grid)
        self.assertEqual(third["firstPlans"], {"generation": None, "export": None})
        self.assertEqual(third["generation"]["planKwh"], 1800)

    def test_next_month_loss_uses_local_report_dates_and_only_the_same_station(self):
        self.assertIsNone(self.read()["nextMonthLoss"])
        with testkit.transaction(self.writer, write=True):
            self.writer.execute("UPDATE defects_records SET lostKwh=7 WHERE stationId='S1'")
        empty = dict(stationId="S1", month="2026-12", total=0, known=0, reportedKwh=None)
        self.assertEqual(self.read()["nextMonthLoss"], empty)
        with testkit.transaction(self.writer, write=True):
            # 东八区 12 月 1 日 00:00:00，1 月 1 日 00:00:00，及另一站同日。
            self.writer.executemany("""
                INSERT INTO defects_records(stationId,id,reportedAt,lostKwh,version)
                VALUES(?,?,?,?,1)
            """, [("S1", "sample-1", "2026-11-30T16:00:00Z", 81),
                  ("S1", "sample-2", "2026-12-31T15:59:59Z", 0),
                  ("S1", "sample-3", "2026-12-01T13:00:00+08:00", None),
                  ("S1", "sample-4", "2026-12-31T16:00:00Z", 500),
                  ("S2", "sample-5", "2026-12-01T00:00:00+08:00", 900)])
        expected = dict(empty, total=3, known=2, reportedKwh=81)
        self.reader.begin(False, self.reader.purpose)
        first = self.read()
        self.assertEqual(first["nextMonthLoss"], expected)
        with testkit.transaction(self.writer, write=True):
            self.writer.execute("UPDATE defects_records SET lostKwh=0 WHERE id='sample-1'")
        self.assertEqual(self.read()["nextMonthLoss"], expected)
        self.reader.rollback()
        refreshed = self.read()
        self.assertEqual(refreshed["nextMonthLoss"], dict(expected, reportedKwh=0))
        self.assertNotEqual(refreshed["snapshot"], first["snapshot"])
        self.assertEqual(refreshed["gridSnapshot"], first["gridSnapshot"])
        with testkit.transaction(self.writer, write=True):
            self.writer.execute("UPDATE defects_records SET version=0 WHERE id='sample-1'")
        damaged = self.read()
        self.assertIsNone(damaged["nextMonthLoss"])
        self.assertEqual(damaged["defects"], first["defects"])

    def test_december_loss_preview_rolls_to_january_and_skips_unrepresentable_dates(self):
        from .reconciliation import _next_month_loss
        rows = [dict(lostKwh=7)]
        self.assertEqual(_next_month_loss(self.reader, "S1", "2028-12", rows)["month"], "2029-01")
        self.assertIsNone(_next_month_loss(self.reader, "S1", "9999-12", rows))
        self.assertIsNone(_next_month_loss(self.reader, "S1", "2028-12", [dict(lostKwh=0)]))

    def test_outer_transaction_and_ticket_only_revision(self):
        self.reader.begin(False, self.reader.purpose)
        first = self.read()
        with testkit.transaction(self.writer, write=True):
            self.writer.execute("UPDATE defects_records SET version=version+1 WHERE stationId='S1'")
        again = self.read()
        self.assertTrue(self.reader.in_transaction)
        self.assertEqual(again["snapshot"], first["snapshot"])
        self.reader.rollback()
        refreshed = self.read()
        self.assertEqual(first["gridSnapshot"], refreshed["gridSnapshot"])
        self.assertEqual(first["meter"], refreshed["meter"])
        self.assertNotEqual(first["defects"]["snapshot"], refreshed["defects"]["snapshot"])
        self.assertNotEqual(first["snapshot"], refreshed["snapshot"])

    def test_late_failure_does_not_close_the_callers_transaction(self):
        self.reader.begin(False, self.reader.purpose)
        with self.assertRaises(domain.Problem) as error:
            self.read("0" * 64)
        self.assertEqual(error.exception.status, 409)
        self.assertTrue(self.reader.in_transaction)
        self.assertEqual(self.read()["gridSnapshot"], self.version)
        self.reader.rollback()
