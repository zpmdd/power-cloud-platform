"""用虚构电站和隔离库核对发电计划、日报补录及原报表。"""
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier
from unittest.mock import patch
from urllib.parse import urlsplit

import domain
import server
from modules import generation, metering


def request(db, path, method="GET", body=None, role="operator", sid="S1", allowed=None):
    with db:
        db.execute("BEGIN" if method == "GET" else "BEGIN IMMEDIATE")
        return server.route(db, method, urlsplit(f"/api/stations/{sid}/{path}"),
                            role, body or {}, allowed_stations=allowed)


class GenerationTest(unittest.TestCase):
    def setUp(self):
        registry = patch.dict(server.REGISTRY, generation=generation)
        registry.start()
        self.addCleanup(registry.stop)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        with self.db:
            domain.initialize(self.db)
            metering.initialize(self.db)
            generation.initialize(self.db)

    def call(self, *args, **kwargs):
        return request(self.db, *args, **kwargs)

    def reject(self, code, *args, **kwargs):
        with self.assertRaises(domain.Problem) as error:
            self.call(*args, **kwargs)
        self.assertEqual(error.exception.status, code, args)
        self.assertTrue(str(error.exception))

    def test_existing_plan_and_independent_metering(self):
        path = "generation/plans/2026-11"
        original = self.call("metering")
        self.assertEqual(self.call("generation"), dict(
            stationId="S1", month="2026-11", planKwh=5616000, planVersion=1, missingDates=[]))
        initial = dict(version=1, beforeKwh=None, kwh=5616000, reason=None, role=None, at=None)
        self.assertEqual(self.call(path + "/history"), [initial])
        change = dict(kwh=0, version=1, reason="  虚构修订  ")
        state = self.call(path, "PUT", change)
        self.assertEqual((state["planKwh"], state["planVersion"]), (0, 2))
        self.reject(409, path, "PUT", change)
        self.reject(400, path, "PUT", dict(change, version=2))
        self.assertEqual(self.call("generation", role="reviewer"), state)
        self.assertEqual(self.call("energy")["planKwh"], 0)
        self.assertTrue(self.call("reports")["hasPlan"])
        self.assertIsNone(self.call("reports")["completionRate"])
        updated = self.call("metering")
        self.assertEqual(updated["metrics"]["generation"]["planKwh"], 0)
        for kind in ("export", "import", "auxiliary"):
            self.assertEqual(updated["metrics"][kind], original["metrics"][kind])
        self.assertEqual(updated["days"], original["days"])
        self.assertEqual(updated["analysis"], original["analysis"])
        first, second = self.call(path + "/history", role="manager")
        self.assertEqual(first, initial)
        self.assertEqual(second, dict(version=2, beforeKwh=5616000, kwh=0,
                                      reason="虚构修订", role="operator", at=second["at"]))
        self.assertTrue(second["at"].endswith("+08:00"))

    def test_empty_month_zero_plan_and_live_totals(self):
        path = "generation/plans/2028-02"
        initial = self.call("generation?month=2028-02")
        self.assertEqual(initial, dict(stationId="S1", month="2028-02", planKwh=None,
                                       planVersion=0, missingDates=[f"2028-02-{d:02}" for d in range(1, 30)]))
        self.assertEqual(self.call(path + "/history"), [])
        plan = dict(version=0, kwh=0, reason="虚构新建")
        self.assertEqual(self.call(path, "PUT", plan), dict(initial, planKwh=0, planVersion=1))
        self.reject(409, path, "PUT", plan)
        before = self.call("reports?month=2028-02")
        self.assertTrue(before["hasPlan"])
        self.assertFalse(before["hasData"])
        self.call(path, "PUT", dict(version=1, kwh=32, reason="虚构复核"))
        history = self.call(path + "/history")
        self.assertEqual([(r["version"], r["beforeKwh"], r["kwh"]) for r in history],
                         [(1, None, 0), (2, 0, 32)])
        self.assertEqual(history[0]["reason"], "虚构新建")
        day = self.call("generation/days/2028-02-29", "POST", dict(kwh=1, reason="虚构补录"))
        self.assertEqual(day, dict(initial, planVersion=2, planKwh=32,
                                   missingDates=initial["missingDates"][:-1]))
        self.assertEqual(self.call("generation?month=2028-02"), day)
        monthly = self.call("reports?month=2028-02")
        yearly = self.call("reports/annual?year=2028")
        grid = self.call("reports/grid?year=2028")["total"]["metrics"]
        for row in (monthly, yearly["months"][1], yearly["total"], grid["generation"]):
            self.assertEqual((row["planKwh"], row["actualKwh"], row["completionRate"]), (32, 1, 3.13))
        self.assertIsNone(grid["export"]["planKwh"])
        self.assertIsNone(grid["export"]["actualKwh"])
        self.assertEqual(self.call("energy?month=2028-02")["days"], [
            dict(date="2028-02-29", kwh=1, version=1)])
        self.assertIn("S1,2028-02-29,1,1", self.call("export?month=2028-02")[2])

    def test_supplement_without_plan_and_existing_revision_flow(self):
        day = "generation/days/2027-03-02"
        old = "energy/2027-03-02"
        self.call("metering/daily/2027-03-02", "POST", dict(version=0, exportKwh=17, reason="虚构上网"))
        self.assertIn("2027-03-02", self.call("generation?month=2027-03")["missingDates"])
        state = self.call(day, "POST", dict(kwh=0, reason="虚构补录"))
        self.assertEqual((state["planKwh"], state["planVersion"]), (None, 0))
        self.assertNotIn("2027-03-02", state["missingDates"])
        self.assertEqual(len(state["missingDates"]), 30)
        self.assertEqual(self.call(old + "/history"), [])
        self.reject(409, day, "POST", dict(kwh=321, reason="虚构重复"))
        self.reject(409, "generation/days/2026-11-01", "POST", dict(kwh=1, reason="虚构重复"))
        report = self.call("reports?month=2027-03")
        self.assertEqual((report["hasPlan"], report["hasData"], report["actualKwh"]), (False, True, 0))
        edit = dict(version=1, kwh=145, reason="虚构后续修订")
        self.call(old, "PUT", edit)
        self.reject(409, old, "PUT", edit)
        addition, revision = self.call(day + "/history")
        self.assertEqual((addition["kwh"], addition["beforeKwh"], addition["version"],
                          addition["reason"]), (0, None, 1, "虚构补录"))
        self.assertEqual([revision], self.call(old + "/history"))
        self.assertEqual((revision["beforeKwh"], revision["kwh"], revision["version"]), (0, 145, 2))
        self.assertEqual(self.call("reports?month=2027-03")["actualKwh"], 145)
        self.assertEqual(self.call("metering?month=2027-03")["metrics"]["export"]["actualKwh"], 17)

    def test_bad_input_station_scope_and_read_only_roles(self):
        plan, day = "generation/plans/2027-02", "generation/days/2027-02-01"
        for path in ("generation?month=", "generation?month=2026-11&month=2026-12",
                     "generation?month=2027-13", "generation?sid=S2", "generation/plans/0000-01/history",
                     "generation/days/2027-02-29/history", "generation/days/2026-1-01/history"):
            self.reject(400, path)
        self.reject(404, "generation/days/2027-02-01/unknown")
        self.reject(405, day, "PUT")
        self.reject(405, plan, "POST")
        self.reject(400, "generation/days/2026-04-31", "POST", dict(kwh=1, reason="虚构"))
        self.reject(400, day, "POST", dict(kwh=1, version=0, reason="虚构"))
        for version in (-1, "0", 0.0, False, None):
            self.reject(400, plan, "PUT", dict(kwh=1, reason="虚构", version=version))
        for path, method, fields in ((plan, "PUT", {"version": 0}), (day, "POST", {})):
            valid = dict(fields, kwh=1, reason="虚构")
            for value in (True, -1, 1.5, "1", None, 10**9 + 1):
                self.reject(400, path, method, dict(valid, kwh=value))
            for reason in (None, "", "  ", "字" * 1001):
                self.reject(400, path, method, dict(valid, reason=reason))
            self.reject(400, path, method, dict(valid, station="S2"))
            for role in ("manager", "reviewer"):
                self.reject(403, path, method, valid, role=role)
            self.reject(403, path, method, valid, sid="S2")
            self.reject(403, path + "/history", role="manager", allowed={"S2"})
            self.assertEqual(self.call(path + "/history"), [])
            self.call(path, method, valid)
            self.assertEqual(self.call(path + "/history", sid="S2", role="manager"), [])
        self.reject(403, "generation", sid="S2")
        self.reject(403, "generation", role="manager", allowed={"S2"})
        self.db.execute("PRAGMA query_only = ON")
        other = self.call("generation?month=2027-02", sid="S2", role="manager", allowed={"S2"})
        self.assertIsNone(other["planKwh"])
        self.assertEqual(len(other["missingDates"]), 28)

    def test_failure_rolls_back_both_current_value_and_history(self):
        # 在隔离库中分别拒绝第二次写入，验证服务事务不会留下半条操作。
        for table, path, method, body in (
            ("plans", "generation/plans/2027-01", "PUT", dict(version=0, kwh=1, reason="虚构")),
            ("generation_history", "generation/days/2027-01-01", "POST", dict(kwh=3, reason="虚构")),
        ):
            def deny_insert(action, name, column, dbname, trigger):
                if action == sqlite3.SQLITE_INSERT and name == table:
                    return sqlite3.SQLITE_DENY
                return sqlite3.SQLITE_OK

            self.db.set_authorizer(deny_insert)
            try:
                with self.assertRaises(sqlite3.DatabaseError):
                    self.call(path, method, body)
            finally:
                # Python 3.9 的 set_authorizer 不支持用 None 移除回调。
                self.db.set_authorizer(lambda *_: sqlite3.SQLITE_OK)
            self.assertEqual(self.call(path + "/history"), [])
        self.assertEqual(self.call("generation?month=2027-01")["planVersion"], 0)
        self.assertEqual(self.call("energy?month=2027-01")["days"], [])

    def test_concurrent_writes_and_restart_on_legacy_database(self):
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "generation.sqlite"
            with closing(sqlite3.connect(file)) as db, db:
                domain.initialize(db)
                schema = db.execute("SELECT sql FROM sqlite_master WHERE name IN ('daily','plans')").fetchall()
                generation.initialize(db)
                self.assertTrue(db.in_transaction)

            def race(path, method, fields):
                gate = Barrier(4, timeout=5)

                def worker(number):
                    with closing(sqlite3.connect(file)) as conn:
                        conn.row_factory = sqlite3.Row
                        gate.wait()
                        try:
                            request(conn, path, method, dict(fields, kwh=number, reason="虚构并发"))
                            return 200
                        except domain.Problem as error:
                            return error.status

                with ThreadPoolExecutor(max_workers=4) as pool:
                    self.assertEqual(sorted(pool.map(worker, range(1, 5))), [200, 409, 409, 409])

            plan = "generation/plans/2027-01"
            day = "generation/days/2027-01-01"
            race(plan, "PUT", dict(version=0))
            race(day, "POST", {})
            race("generation/plans/2026-11", "PUT", dict(version=1))
            with closing(sqlite3.connect(file)) as db:
                db.row_factory = sqlite3.Row
                with db:
                    domain.initialize(db)
                    generation.initialize(db)
                    generation.initialize(db)
                self.assertEqual([tuple(r) for r in db.execute(
                    "SELECT sql FROM sqlite_master WHERE name IN ('daily','plans')")], schema)
                entry, = request(db, plan + "/history")
                creation, = request(db, day + "/history")
                energy = request(db, "energy?month=2027-01")
                self.assertEqual((energy["planKwh"], energy["actualKwh"]), (entry["kwh"], creation["kwh"]))
                self.assertEqual(energy["days"][0]["version"], 1)
                initial, revised = request(db, "generation/plans/2026-11/history")
                self.assertEqual(initial["kwh"], 5616000)
                self.assertEqual(revised["kwh"], request(db, "energy")["planKwh"])
                self.assertEqual(request(db, "generation")["planVersion"], 2)
