"""电量报表并读时，站点和修订仍可使用各自事务。"""
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing, contextmanager
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import server


class ReportQueueTest(unittest.TestCase):
    month = "/api/stations/S1/reports?month=2026-11"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.http = self.start("first")

    def start(self, name):
        http = server.create_server(self.root / (name + ".sqlite"))
        self.addCleanup(http.server_close)
        thread = threading.Thread(target=http.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(http.shutdown)
        return http

    @staticmethod
    def request(http, path, body=None):
        with closing(HTTPConnection("127.0.0.1", http.server_port, timeout=5)) as client:
            client.request("GET" if body is None else "PUT", path, body and json.dumps(body),
                           {"X-Demo-Role": "operator", "Content-Type": "application/json"})
            response = client.getresponse()
            return response.status, json.loads(response.read())

    def test_queued_report_sees_revision_and_does_not_block_other_work(self):
        other = self.start("second")
        waiting = threading.Event()
        original = server.report_slot

        @contextmanager
        def observe(http, method, parts):
            limit = original(http, method, parts)
            if limit is self.http.report_slots:
                waiting.set()
            with limit:
                yield

        with patch.object(server, "report_slot", observe), ThreadPoolExecutor(1) as pool:
            with ExitStack() as held:
                for _ in range(2):
                    self.assertTrue(self.http.report_slots.acquire(blocking=False))
                    held.callback(self.http.report_slots.release)
                self.assertFalse(self.http.report_slots.acquire(blocking=False))
                pending = pool.submit(self.request, self.http, self.month)
                self.assertTrue(waiting.wait(3))
                self.assertFalse(pending.done())
                self.assertEqual(self.request(self.http, "/api/stations")[0], 200)
                self.assertEqual(self.request(other, self.month)[1]["actualKwh"], 5459280)
                code, data = self.request(self.http, "/api/stations/S1/energy/2026-11-01",
                                          dict(kwh=245203, version=1, reason="虚构修订"))
                self.assertEqual((code, data["actualKwh"]), (200, 5459299))
                self.assertFalse(pending.done())
            code, data = pending.result(timeout=5)
            self.assertEqual((code, data["actualKwh"]), (200, 5459299))

    def test_limits_apply_to_reports_and_are_returned_after_errors(self):
        self.assertGreaterEqual(self.http.request_queue_size, 128)
        for path in ("/api/stations/S1/reports", "/api/stations/S1/reports/annual",
                     "/api/stations/S1/reports/grid/export", "/api/reports/comparison",
                     "/api/stations/S1/permit-drills/receipts", "/api/stations/S1/permit-drills/receipts/export",
                     "/api/stations/S1/survey-reports", "/api/stations/S1/survey-reports/tasks/T1/export"):
            self.assertIs(server.report_slot(self.http, "GET", path.split("/")), self.http.report_slots)
        for path in ("/api/stations/S1/permit-drills", "/api/stations/S1/permit-drills/sample/actions",
                     "/api/stations/S1/energy", "/api/stations/S1/tasks", "/api/stations/S1/checklists/reports"):
            self.assertIsNot(server.report_slot(self.http, "GET", path.split("/")), self.http.report_slots)
        for _ in range(3):
            self.assertEqual(self.request(self.http, "/api/stations/S1/reports?month=0")[0], 400)
            self.assertEqual(self.request(self.http, "/api/stations/S1/permit-drills/receipts/export")[0], 400)
        self.assertEqual(self.request(self.http, self.month)[0], 200)
