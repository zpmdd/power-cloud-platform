"""两个独立数据库连接同时修订同一天，只有一条能提交。"""
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier

from domain import Problem, initialize, monthly, revise


class RevisionTest(unittest.TestCase):
    def test_atomic_revision(self):
        gate = Barrier(2, timeout=5)
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "test.sqlite"
            with closing(sqlite3.connect(path)) as db, db:
                db.row_factory = sqlite3.Row
                initialize(db)
                initial = monthly(db, "S1", "2026-11")

            def write(value):
                with closing(sqlite3.connect(path)) as conn, conn:
                    conn.row_factory = sqlite3.Row
                    gate.wait()
                    conn.execute("BEGIN IMMEDIATE")
                    try:
                        revise(conn, "S1", "2026-11-01", "operator",
                               dict(kwh=value, version=1, reason="复核"))
                    except Problem as error:
                        return error.status
                    return 200

            with ThreadPoolExecutor(2) as executor:
                self.assertEqual(sorted(executor.map(write, [3, 7])), [200, 409])
            with closing(sqlite3.connect(path)) as db:
                db.row_factory = sqlite3.Row
                report = monthly(db, "S1", "2026-11")
                first = report["days"][0]
                self.assertIn(first["kwh"], (3, 7))
                self.assertEqual(first["version"], 2)
                self.assertEqual(report["actualKwh"] - initial["actualKwh"],
                                 first["kwh"] - initial["days"][0]["kwh"])
                self.assertEqual(db.execute("SELECT COUNT(*) FROM revisions").fetchone()[0], 1)
