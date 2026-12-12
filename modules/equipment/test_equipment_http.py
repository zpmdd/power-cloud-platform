"""隔离实例使用真实 HTTP 处理器、临时库和系统分配的回环端口。"""
import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import patch

import server
from modules import equipment


class QuietHandler(server.Handler):
    def log_message(self, *args):
        pass


class EquipmentHttpTests(unittest.TestCase):
    def setUp(self):
        clock = patch.object(equipment, "now", return_value="2026-12-12T12:00:00+08:00")
        clock.start()
        self.addCleanup(clock.stop)
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "test.sqlite"
        with closing(sqlite3.connect(path)) as db, db:
            db.row_factory = sqlite3.Row
            equipment.initialize(db)
        registry = patch.dict(server.REGISTRY, {"equipment": equipment})
        registry.start()
        self.addCleanup(registry.stop)
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        self.http.db_path = path
        self.addCleanup(self.http.server_close)
        worker = Thread(target=self.http.serve_forever, args=(0.05,), daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.http.shutdown)

    def request(self, path, method="GET", body=None, role="operator", sid="S1"):
        with closing(HTTPConnection(*self.http.server_address, timeout=5)) as conn:
            conn.request(method, f"/api/stations/{sid}/equipment/{path}",
                         json.dumps(body) if body is not None else None,
                         {"X-Demo-Role": role, "Content-Type": "application/json"})
            response = conn.getresponse()
            return response.status, json.load(response)

    def test_concurrent_tool_edits(self):
        path = "tools/S1-T1"

        def change(code):
            return self.request(path, "PUT", dict(version=1, code=code))

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = dict(pool.map(change, ("DEMO-A", "DEMO-B")))
        self.assertEqual(set(results), {200, 409})
        self.assertIn("error", results[409])
        self.assertEqual(results[200]["version"], 2)
        self.assertEqual(self.request(path), (200, results[200]))
        self.assertEqual(self.request(path, sid="S2")[0], 403)
        self.assertEqual(self.request(path, role="manager", sid="S2")[0], 404)

    def test_event_creation_filter_and_role(self):
        code, event = self.request("events", "POST", dict(
            project="示例组（虚构）", type="other", occurredAt="2026-10-01T00:00",
            description="台账记录遗漏（虚构）"))
        self.assertEqual(code, 200)
        path = "events/" + event["id"] + "/actions"
        change = dict(action="analyze", note="初步记录（虚构）", version=1)
        self.assertEqual(self.request(path, "POST", change, "reviewer")[0], 403)
        self.assertEqual(self.request(path, "POST", change)[0], 200)
        code, result = self.request("events?month=2026-10&status=analyzed")
        self.assertEqual(code, 200)
        self.assertEqual([item["id"] for item in result["items"]], [event["id"]])
