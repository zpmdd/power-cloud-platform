"""独立虚构库中以第二个连接插入修订，验证逐日核对不会拼接两个时点。"""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

import domain
import server
from modules import metering


PERIOD = "year=2026&startMonth=11&endMonth=11&status=all"


class MonthlySourcesTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        path = Path(work.name) / "readings.sqlite"
        self.reader = sqlite3.connect(path)
        self.addCleanup(self.reader.close)
        self.reader.row_factory = sqlite3.Row
        with self.reader:
            self.reader.execute("PRAGMA journal_mode=WAL")
            server.initialize_business(self.reader)
        self.writer = sqlite3.connect(path)
        self.addCleanup(self.writer.close)
        self.reader.execute("PRAGMA query_only=ON")
        self.version = self.get("?" + PERIOD)["snapshot"]

    def get(self, suffix):
        path = urlsplit("/api/stations/S1/reports/grid" + suffix)
        return server.route(self.reader, "GET", path, "operator", {})

    def read(self, version=None):
        return self.get("/reconciliation?" + PERIOD + "&snapshot=" + (version or self.version))

    def test_writer_commits_between_sources(self):
        baseline = self.read()
        handle = metering.handle
        changed = []

        def update_after_grid(db, method, sid, tail, query, role, body):
            if tail == []:
                self.assertTrue(db.in_transaction)
                with self.writer as writer:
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
            return handle(db, method, sid, tail, query, role, body)

        with patch.object(metering, "handle", update_after_grid):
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
        self.writer.row_factory = sqlite3.Row
        path = urlsplit(f"/api/stations/S1/{source}/plans/{month}")
        method = "POST" if source == "metering" and version == 0 else "PUT"
        with self.writer:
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
        with self.writer:
            self.writer.execute("DELETE FROM metering_plans WHERE station='S1' AND period='2026-11' AND version=2")
        second = self.read(grid)
        self.assertEqual(second["firstPlans"], {"generation": 5616000, "export": None})
        self.assertNotEqual(first["snapshot"], second["snapshot"])
        with self.writer:
            self.writer.execute("UPDATE generation_history SET beforeKwh=19 WHERE station='S1' AND period='2026-11' AND version=3")
        third = self.read(grid)
        self.assertEqual(third["firstPlans"], {"generation": None, "export": None})
        self.assertEqual(third["generation"]["planKwh"], 1800)

    def test_outer_transaction_and_ticket_only_revision(self):
        self.reader.execute("BEGIN")
        first = self.read()
        with self.writer:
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
        self.reader.execute("BEGIN")
        with self.assertRaises(domain.Problem) as error:
            self.read("0" * 64)
        self.assertEqual(error.exception.status, 409)
        self.assertTrue(self.reader.in_transaction)
        self.assertEqual(self.read()["gridSnapshot"], self.version)
        self.reader.rollback()
