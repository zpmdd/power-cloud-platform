"""在独立临时库和系统分配的回环端口上复验 HTTP 事务边界。"""
import csv
import io
import json
import sqlite3
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlencode

import server
from modules import training


class QuietHandler(server.Handler):
    def log_message(self, *args):
        pass


class TrainingHTTPTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.database = Path(temp.name) / "test.sqlite"
        self.initialize()
        # 单独检出业务模块时也可运行。仅替换测试进程里的分发表。
        registry = patch.object(server, "REGISTRY", {"training": training})
        registry.start()
        self.addCleanup(registry.stop)
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        self.addCleanup(httpd.server_close)
        httpd.db_path = self.database
        self.address = httpd.server_address
        thread = threading.Thread(target=httpd.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(httpd.shutdown)

    def initialize(self):
        with closing(sqlite3.connect(self.database)) as db, db:
            db.row_factory = sqlite3.Row
            training.initialize(db)

    def http(self, tail, method="GET", data=None, role="operator", sid="S1"):
        with closing(HTTPConnection(*self.address, timeout=5)) as client:
            client.request(method, f"/api/stations/{sid}/training/{tail}",
                           None if data is None else json.dumps(data),
                           {"X-Demo-Role": role, "Content-Type": "application/json"})
            response = client.getresponse()
            payload = response.read().decode("utf-8-sig")
            if response.getheader("Content-Type").startswith("application/json"):
                payload = json.loads(payload)
            return response.status, payload

    def test_parallel_revision_single_winner_and_restart(self):
        body = dict(date="2026-10-31", project="虚构项目", title="虚构课堂", owner="虚构讲师",
                    content="签到复核", attendees=0)
        status, created = self.http("records", "POST", body)
        self.assertEqual(status, 200)
        path = "records/" + created["id"]
        barrier = threading.Barrier(2, timeout=5)

        def revise(count):
            barrier.wait()
            return self.http(path, "PUT", dict(body, version=1, attendees=count))

        with ThreadPoolExecutor(2) as pool:
            results = sorted(pool.map(revise, (2, 3)))
        self.assertEqual([status for status, _ in results], [200, 409])
        self.initialize()
        status, current = self.http(path, role="reviewer")
        self.assertEqual((status, current["version"], current["attendees"]),
                         (200, 2, results[0][1]["attendees"]))
        self.assertEqual([a["mime"] for a in current["attachments"]], ["image/svg+xml", "application/pdf"])
        self.assertEqual(self.http(path, role="manager", sid="S2")[0], 404)
        self.assertEqual(self.http(path, "PUT", body, role="manager")[0], 403)

    def test_parallel_void_has_one_history_entry_and_invalidates_export(self):
        path = "certificates/S1-C1"
        _, ledger = self.http("certificates")
        query = "?" + urlencode(dict(asOf=ledger["asOf"], snapshot=ledger["snapshot"], groupBy="person"))
        self.assertEqual(self.http("certificates/export" + query)[0], 200)
        barrier = threading.Barrier(2, timeout=5)

        def submit(reason):
            barrier.wait()
            return self.http(path + "/void", "POST", dict(version=1, reason=reason, confirm=True))

        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(submit, ("重复录入（虚构）", "资料变更（虚构）")))
        self.assertEqual(sorted(status for status, _ in results), [200, 409])
        winner = next(row for status, row in results if status == 200)
        self.initialize()
        self.assertEqual(self.http("certificates/export" + query)[0], 409)
        self.assertEqual(self.http("certificates")[1]["summary"]["total"], 4)
        history = self.http(path + "/history", role="manager")[1]
        self.assertEqual([row["action"] for row in history], ["void", "baseline"])
        self.assertEqual(history[0]["reason"], winner["voidReason"])
        self.assertEqual(self.http("certificates/voided", role="reviewer")[1], history[:1])

    def test_ledger_write_filter_and_export(self):
        body = dict(personId="DEMO-A", person="虚构讲师", department="虚构培训部", project="虚构项目",
                    category="虚构培训证", number="DEMO-A1", reviewDate="2026-12-01")
        self.assertEqual(self.http("certificates", "POST", body, role="reviewer")[0], 403)
        status, created = self.http("certificates", "POST", body)
        self.assertEqual(status, 200)
        path = "certificates/" + created["id"]
        status, changed = self.http(path, "PUT", dict(body, version=1, reviewDate="2026-12-08"))
        self.assertEqual((status, changed["version"]), (200, 2))
        query = "?" + urlencode(dict(person="讲师", asOf="2026-12-01", status="due"))
        status, data = self.http("certificates" + query, role="manager")
        self.assertEqual((status, data["summary"]["urgent"]), (200, 1))
        status, text = self.http("certificates/export" + query, role="manager")
        header, row = list(csv.reader(io.StringIO(text)))
        self.assertEqual((status, len(row)), (200, len(header)))
        self.assertEqual(row[6], data["certificates"][0]["number"])
        self.assertEqual(self.http("certificates/export" + query, sid="S2")[0], 403)


if __name__ == "__main__":
    unittest.main()
