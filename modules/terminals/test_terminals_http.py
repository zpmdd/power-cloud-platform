"""临时库与独立回环端口，验证实际 HTTP 响应及写入冲突。"""

import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from unittest.mock import patch

import server
from modules import terminals


class TerminalHttpTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        db_path = Path(temp.name) / "demo.sqlite"
        with closing(sqlite3.connect(db_path)) as db, db:
            db.row_factory = sqlite3.Row
            terminals.initialize(db)
        registry = patch.dict(server.REGISTRY, {"terminals": terminals})
        registry.start()
        self.addCleanup(registry.stop)
        http = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        http.db_path = db_path
        self.address = http.server_address
        thread = Thread(target=http.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(http.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(http.shutdown)

    def request(self, method, tail="", body=None, role="operator"):
        with closing(HTTPConnection(*self.address, timeout=5)) as client:
            client.request(method, "/api/stations/S1/terminals" + tail,
                           json.dumps(body) if body else None,
                           {"X-Demo-Role": role, "Content-Type": "application/json"})
            response = client.getresponse()
            data = response.read()
            if response.getheader("Content-Type").startswith("text/csv"):
                self.assertIn("S1-terminals.csv", response.getheader("Content-Disposition"))
                return response.status, data.decode("utf-8-sig")
            return response.status, json.loads(data)

    def test_concurrent_edits_and_filtered_download(self):
        fields = dict(code="PAD-CT", name="虚构测试", taskType="production")
        status, created = self.request("POST", body=fields)
        self.assertEqual(status, 200)
        path = "/" + created["id"]
        with ThreadPoolExecutor(max_workers=2) as pool:
            writes = [pool.submit(self.request, "PUT", path, dict(fields, name=name, version=1))
                      for name in ("=虚构一", "@虚构二")]
        results = sorted(write.result() for write in writes)
        self.assertEqual([status for status, _ in results], [200, 409])
        self.assertEqual(self.request("GET", path), results[0])
        confirm = dict(status="enabled", version=2, confirmed=True)
        self.assertEqual(self.request("PUT", path + "/status", confirm, "manager")[0], 403)
        self.assertEqual(self.request("PUT", path + "/status", confirm)[1]["version"], 3)
        query = "?code=pad-ct&taskType=production&status=enabled"
        self.assertEqual(len(self.request("GET", query)[1]), 1)
        status, csv = self.request("GET", "/export" + query, role="manager")
        self.assertEqual(status, 200)
        self.assertEqual(len(csv.splitlines()), 2)
        self.assertIn("'" + results[0][1]["name"], csv)
