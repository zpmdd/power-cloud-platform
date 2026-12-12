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
        for name in ("gridSnapshot", "meter", "generation", "defects", "snapshot"):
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
