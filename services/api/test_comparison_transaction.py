"""跨站读取期间，另一连接提交的修订只应在下次查询可见。"""
import json
import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

from domain import monthly, revise
from server import REGISTRY, create_server


class ComparisonTransactionTest(unittest.TestCase):
    path = "/api/reports/comparison?station=S2&station=S1&year=2026&startMonth=11&endMonth=11"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path_db = Path(tmp.name) / "sample.sqlite"
        server = create_server(self.path_db)
        self.addCleanup(server.server_close)
        # 只在临时库启用 WAL，使写入可以在读取下一站之前提交。
        with closing(sqlite3.connect(self.path_db)) as db:
            self.assertEqual(db.execute("PRAGMA journal_mode=WAL").fetchone()[0], "wal")
        self.port = server.server_port
        thread = threading.Thread(target=server.serve_forever, args=(0.03,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)

    def report(self, suffix="", status=200):
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request("GET", self.path + suffix, headers={"X-Demo-Role": "manager"})
            response = client.getresponse()
            self.assertEqual(response.status, status)
            return json.loads(response.read())

    def test_revision_between_stations(self):
        before = self.report()
        reports = REGISTRY["reports"]
        read_grid = reports.grid_report
        sequence = []

        def read_then_revise(db, sid, *args, **kwargs):
            grid = read_grid(db, sid, *args, **kwargs)
            sequence.append(sid)
            if sid == "S2":
                with closing(sqlite3.connect(self.path_db)) as writer, writer:
                    writer.row_factory = sqlite3.Row
                    first = monthly(writer, "S1", "2026-11")["days"][0]
                    revise(writer, "S1", first["date"], "operator",
                           dict(version=first["version"], kwh=first["kwh"] + 1, reason="虚构样例修订"))
            return grid

        with patch.object(reports, "grid_report", read_then_revise):
            during = self.report()
        self.assertEqual(sequence, ["S2", "S1"])
        self.assertEqual(during, before)
        after = self.report()
        self.assertEqual(after["stations"][0], before["stations"][0])

        def actual(report):
            return report["stations"][1]["grid"]["months"][0]["metrics"]["generation"]["actualKwh"]

        self.assertEqual(actual(after), actual(before) + 1)
        self.assertNotEqual(after["snapshot"], before["snapshot"])
        self.report("&snapshot=" + before["snapshot"], status=409)
        self.assertEqual(self.report("&snapshot=" + after["snapshot"]), after)
