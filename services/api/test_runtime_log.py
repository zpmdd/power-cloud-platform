"""本地 HTTP、业务事务与匿名运行记录联验。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stderr
from http.client import HTTPConnection
from io import StringIO
import json
from pathlib import Path
from secrets import token_hex
import sqlite3
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

from domain import Problem
from runtime_log import RuntimeLog, summarize
from server import create_server


class RuntimeTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.db = self.root / "sample.sqlite"

    def serve(self, console=False):
        self.http = create_server(self.db, runtime_dir=None if console else self.root)
        thread = Thread(target=self.http.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.http.shutdown)
        if not console:
            self.folder = self.http.runtime_log.folder

    def send(self, path, expected=200, body=None, role="operator"):
        with closing(HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)) as client:
            payload = json.dumps(body).encode() if body is not None else None
            client.request("POST" if body is not None else "GET", "/api/" + path, payload,
                           {"Origin": "http://localhost:3100", "X-Demo-Role": role})
            res = client.getresponse()
            self.assertEqual(res.status, expected)
            self.assertIn("X-Request-Id", res.headers["Access-Control-Expose-Headers"])
            key = res.headers["X-Request-Id"]
            self.assertRegex(key, r"^[a-f0-9]{24}$")
            return key, json.loads(res.read())

    def test_database_failure_rollback_and_recovery(self):
        self.serve()
        base = "stations/S1/"
        task = {"planId": "S1-P1"}
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("CREATE TRIGGER stop_activity BEFORE INSERT ON activity_records "
                       "BEGIN SELECT RAISE(ABORT, 'private-failure'); END")
        failed, error = self.send(base + "tasks", 503, task)
        self.assertNotIn("private-failure", str(error))
        self.assertEqual(self.send(base + "tasks")[1], [])
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("DROP TRIGGER stop_activity")
        success, saved = self.send(base + "tasks", body=task)
        events = self.send(base + "activity", role="manager")[1]["items"]
        self.assertEqual([row["subjectId"] for row in events], [saved["id"]])
        self.assertEqual(summarize(self.folder, failed)["status"], 503)
        self.assertEqual(summarize(self.folder, success)["result"], "ok")
        report = summarize(self.folder)
        self.assertEqual(report["results"], {"ok": 3, "unavailable": 1})
        self.assertEqual(report["serverErrors"], {"tasks": 1})
        self.assertGreaterEqual(report["p95Ms"], 0)
        raw = (self.folder / "requests.log").read_text()
        for private in (saved["id"], "S1", "manager", "private-failure", "localhost", str(self.root)):
            self.assertNotIn(private, raw)

    def test_permit_category_keeps_station_and_record_out_of_runtime_log(self):
        self.serve()
        reference = token_hex(16)
        key, _ = self.send("stations/S1/permit-drills/drill-" + reference, 404)
        self.assertEqual(summarize(self.folder, key)["resource"], "permitDrills")
        raw = (self.folder / "requests.log").read_text()
        self.assertNotIn(reference, raw)
        self.assertNotIn("S1", raw)

    def test_survey_report_category_omits_task_and_snapshot(self):
        self.serve()
        reference = token_hex(16)
        key, _ = self.send("stations/S1/survey-reports/tasks/" + reference + "/export?snapshot=" + reference * 2, 404)
        self.assertEqual(summarize(self.folder, key)["resource"], "surveyReports")
        raw = (self.folder / "requests.log").read_text()
        self.assertNotIn(reference, raw)
        self.assertNotIn("S1", raw)

    def test_parallel_reads_and_unknown_resources(self):
        self.serve()
        with ThreadPoolExecutor(6) as pool:
            rows = list(pool.map(lambda _: self.send("stations/S2/energy?month=2026-11", 403), range(30)))
        self.assertEqual(len(set(key for key, _ in rows)), 30)
        self.send("stations/S1/unknown-special?private=example", 404)
        value = token_hex(18)
        self.send("login", 404, {"username": token_hex(12), "password": value})
        self.assertEqual(summarize(self.folder)["results"], {"denied": 30, "missing": 2})
        raw = (self.folder / "requests.log").read_text()
        for private in ("S2", "month", "private", "example", "unknown-special", value):
            self.assertNotIn(private, raw)

    def test_console_log_and_internal_error_are_sanitized(self):
        self.serve(console=True)
        console = StringIO()
        with redirect_stderr(console), patch("server.route", side_effect=RuntimeError("private-error")):
            key, body = self.send("stations/S1/tasks?private=example", 500)
        self.assertEqual(json.loads(console.getvalue())["requestId"], key)
        self.assertNotIn("private", console.getvalue() + str(body))
        self.assertEqual(self.send("stations/S1/tasks")[1], [])
        self.assertFalse(list(self.root.glob("api-*")))

    def test_each_parallel_console_record_is_one_complete_write(self):
        self.serve(console=True)
        writes = []

        class Console:
            def write(self, text):
                writes.append(text)
                return len(text)

        with redirect_stderr(Console()), ThreadPoolExecutor(6) as pool:
            ids = list(pool.map(lambda _: self.send("stations")[0], range(24)))
        self.assertEqual(len(writes), len(ids))
        self.assertTrue(all(line.endswith("\n") and line.count("\n") == 1 for line in writes))
        self.assertCountEqual([json.loads(line)["requestId"] for line in writes], ids)

    def test_closed_console_does_not_hide_a_successful_write(self):
        self.serve(console=True)
        closed = StringIO()
        closed.close()
        with redirect_stderr(closed):
            _, saved = self.send("stations/S1/tasks", body={"planId": "S1-P1"})
        with redirect_stderr(None):
            _, tasks = self.send("stations/S1/tasks")
        self.assertEqual([t["id"] for t in tasks], [saved["id"]])

    def test_lost_log_file_does_not_report_failed_business_operation(self):
        self.serve()
        console = StringIO()
        with redirect_stderr(console), patch.object(self.http.runtime_log, "shouldRollover", side_effect=OSError):
            key, saved = self.send("stations/S1/tasks", body={"planId": "S1-P1"})
        self.assertIn(key, console.getvalue())
        self.assertNotIn(saved["id"], console.getvalue())
        self.assertEqual([r["id"] for r in self.send("stations/S1/tasks")[1]], [saved["id"]])

    def test_rotation_new_folder_and_bad_line(self):
        self.serve()
        self.http.runtime_log.maxBytes = 260
        first = self.send("stations")[0]
        for _ in range(6):
            last = self.send("stations")[0]
        self.assertEqual(len(list(self.folder.glob("requests.log*"))), 3)
        self.assertEqual(summarize(self.folder)["total"], 3)
        self.assertEqual(summarize(self.folder, last)["resource"], "stations")
        with self.assertRaisesRegex(ValueError, "没有此请求"):
            summarize(self.folder, first)
        with closing(RuntimeLog(self.root)) as later:
            self.assertNotEqual(self.folder, later.folder)
            self.assertEqual(summarize(later.folder)["total"], 0)
            (later.folder / "requests.log").write_text("{bad json")
            with self.assertRaisesRegex(ValueError, "第 1 行"):
                summarize(later.folder)
        with self.assertRaises(Problem):
            create_server(self.db, runtime_dir=self.db)

    def test_repeated_request_ids_within_and_across_files(self):
        self.serve()
        key, _ = self.send("stations")
        current = self.folder / "requests.log"
        raw = current.read_text()
        other = self.folder / "requests.log.1"
        for selected in (None, key):
            current.write_text(raw * 2)
            with self.assertRaisesRegex(ValueError, "requests.log 第 2 行请求编号重复"):
                summarize(self.folder, selected)
            current.write_text(raw)
            other.write_text(json.dumps(dict(json.loads(raw), durationMs=10)))
            with self.assertRaisesRegex(ValueError, "requests.log 第 1 行请求编号重复"):
                summarize(self.folder, selected)
            other.unlink()
        self.assertEqual(summarize(self.folder)["total"], 1)

    def test_incomplete_or_ambiguous_diagnostic_fields(self):
        self.serve()
        key, _ = self.send("stations")
        path = self.folder / "requests.log"
        item = json.loads(path.read_text())
        stamp = "2024-02-29T23:00:01.007+08:00"
        valid = json.dumps(dict(item, time=stamp))
        path.write_text(valid)
        self.assertEqual(summarize(self.folder, key)["time"], stamp)
        for altered in (stamp[:10], stamp[:19], stamp[:-6], stamp[:-6] + "+07:00",
                        stamp.replace(".007", ""), stamp.replace(".007", ".007000"),
                        stamp.replace("T", " "), stamp.replace("2024", "2023")):
            with self.subTest(altered=altered):
                path.write_text(json.dumps(dict(item, time=altered)))
                with self.assertRaisesRegex(ValueError, "第 1 行无法核对"):
                    summarize(self.folder, key)
        path.write_text('{"status":503,' + valid[1:])
        with self.assertRaisesRegex(ValueError, "第 1 行无法核对"):
            summarize(self.folder)
