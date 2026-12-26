"""两个独立数据库连接同时修订同一天，只有一条能提交。"""
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import database
import testkit
from domain import Problem, initialize, monthly, revise


class RevisionTest(unittest.TestCase):
    def test_atomic_revision(self):
        gate = Barrier(2, timeout=5)
        config = testkit.fresh(self)
        with database.session(config, "demo", prepare=True) as db:
            initialize(db)
            initial = monthly(db, "S1", "2026-11")

        def write(value):
            gate.wait()
            with database.session(config, "demo", write=True) as conn:
                try:
                    revise(conn, "S1", "2026-11-01", "operator",
                           dict(kwh=value, version=1, reason="复核"))
                except Problem as error:
                    return error.status
                return 200

        with ThreadPoolExecutor(2) as executor:
            self.assertEqual(sorted(executor.map(write, [3, 7])), [200, 409])
        with database.session(config, "demo") as db:
            report = monthly(db, "S1", "2026-11")
            first = report["days"][0]
            self.assertIn(first["kwh"], (3, 7))
            self.assertEqual(first["version"], 2)
            self.assertEqual(report["actualKwh"] - initial["actualKwh"],
                             first["kwh"] - initial["days"][0]["kwh"])
            self.assertEqual(db.execute("SELECT COUNT(*) FROM revisions").fetchone()[0], 1)
