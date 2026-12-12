"""本机服务写入等待与提交边界。使用独立临时库与实际回环请求。"""
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from threading import Event
from unittest.mock import patch

import server
import test_report_queue


class WriteQueueTest(unittest.TestCase):
    setUp = test_report_queue.ReportQueueTest.setUp
    start = test_report_queue.ReportQueueTest.start
    request = staticmethod(test_report_queue.ReportQueueTest.request)
    day = "/api/stations/S1/energy/2026-11-01"
    month = test_report_queue.ReportQueueTest.month

    @staticmethod
    def change(version=1):
        return dict(kwh=245184 + version, version=version, reason="虚构核对")

    def test_queued_writer_uses_latest_version_without_holding_database_or_reader(self):
        other = self.start("first")
        waiting = Event()
        original = self.http.writer

        class Observed:
            def acquire(self, *, timeout):
                waiting.set()
                return original.acquire(timeout=timeout)

            def release(self):
                original.release()

        with patch.object(self.http, "writer", Observed()), ThreadPoolExecutor(1) as pool:
            with original:
                queued = pool.submit(self.request, self.http, self.day, self.change())
                self.assertTrue(waiting.wait(3))
                self.assertFalse(queued.done())
                self.assertEqual(self.request(self.http, self.month)[1]["actualKwh"], 5459280)
                self.assertEqual(self.request(other, self.day, self.change())[0], 200)
                self.assertFalse(queued.done())
            self.assertEqual(queued.result(timeout=4)[0], 409)
        self.assertEqual(self.request(self.http, self.month)[1]["actualKwh"], 5459281)
        self.assertEqual(self.request(self.http, self.day, self.change(2))[0], 200)

    def test_timeout_never_executes_later_and_failure_returns_slot(self):
        with patch.object(server, "WRITE_WAIT_SECONDS", 0.05):
            with self.http.writer:
                self.assertEqual(self.request(self.http, self.day, self.change())[0], 503)
            with closing(sqlite3.connect(self.http.db_path)) as external:
                external.execute("BEGIN IMMEDIATE")
                self.assertEqual(self.request(self.http, self.day, self.change())[0], 503)
                external.rollback()
        self.assertEqual(self.request(self.http, self.month)[1]["actualKwh"], 5459280)
        self.assertEqual(self.request(self.http, self.day, {"version": 1})[0], 400)
        with patch.object(server, "record_changes", side_effect=sqlite3.OperationalError()):
            self.assertEqual(self.request(self.http, self.day, self.change())[0], 503)
        self.assertEqual(self.request(self.http, self.month)[1]["actualKwh"], 5459280)
        self.assertEqual(self.request(self.http, self.day, self.change())[0], 200)

    def test_commit_and_release_precede_sending_the_response(self):
        sending, finish = Event(), Event()
        original = server.Handler.reply

        def paused(handler, status, data, *args, **kwargs):
            if handler.command == "PUT" and not sending.is_set():
                sending.set()
                finish.wait(4)
            return original(handler, status, data, *args, **kwargs)

        with patch.object(server.Handler, "reply", paused), ThreadPoolExecutor(1) as pool:
            first = pool.submit(self.request, self.http, self.day, self.change())
            try:
                self.assertTrue(sending.wait(3))
                self.assertEqual(self.request(self.http, self.day, self.change(2))[0], 200)
                self.assertFalse(first.done())
            finally:
                finish.set()
            self.assertEqual(first.result(timeout=3)[0], 200)
        self.assertEqual(self.request(self.http, self.month)[1]["actualKwh"], 5459282)
