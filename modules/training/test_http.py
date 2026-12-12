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
import test_accounts_http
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


class TrainingProjectHTTPTests(unittest.TestCase):
    # 真实注册表、独立服务和临时身份库。只借用夹具，不重复执行身份模块用例。
    setUp = test_accounts_http.AccountServerTest.setUp
    start = test_accounts_http.AccountServerTest.start
    login = test_accounts_http.AccountServerTest.login
    request = test_accounts_http.AccountServerTest.request

    def check_filters(self, local):
        with patch.object(server, "Handler", QuietHandler):
            self.start(local=local)
        auth = {role: dict(token=self.login(role, sid)) if local else dict(headers={"X-Demo-Role": role})
                for role, sid in (("operator", "S1"), ("reviewer", "S1"), ("manager", "S2"))}

        def call(path, role="reviewer", status=200, **options):
            result = self.request(path, status=status, **auth[role], **options)
            if status >= 400:
                self.assertTrue(result["error"].strip())
            return result

        base = "stations/S1/training/records"
        project = "虚构甲部"
        exact = base + "?" + urlencode(dict(month="2024-02", projectExact=project))
        partial = base + "?" + urlencode(dict(month="2024-02", project=project))
        other = exact.replace("/S1/", "/S2/")
        if local:
            self.request(exact, status=401)
            call(exact, "manager", 403)
        call(other, "operator", 403)
        call(other, "reviewer", 403)
        self.assertEqual(call(exact)["projects"], [])
        body = dict(date="2024-02-26", project=project, title="虚构交流", owner="虚构讲师",
                    content="虚构资料", attendees=3)
        call(base, status=403, method="POST", body=body)
        first = call(base, "operator", method="POST", body=body)
        planned = call(base, "operator", method="POST",
                       body=dict(body, date="2024-02-29", attendees=0, title="虚构待签到"))
        call(base, "operator", method="POST", body=dict(body, project=project + "二组", attendees=5))
        self.assertEqual(call(partial)["attendees"], 8)
        report = call(exact)
        self.assertEqual((report["records"], report["attendees"]), ([planned, first], 3))
        self.assertEqual(report["projects"], [project, project + "二组"])
        self.assertEqual(call(exact, "operator"), report)
        if not local:
            self.assertEqual(call(exact, "manager"), report)
        self.assertEqual(call(other, "manager")["projects"], [])
        keyword = "&" + urlencode(dict(keyword="交流"))
        self.assertEqual(call(exact + keyword)["records"], [first])
        self.assertEqual(call(partial + keyword)["attendees"], 8)
        call(exact + "&project=demo", status=400)
        edit = dict(body, version=1, project=project + "二组")
        path = base + "/" + first["id"]
        call(path, "operator", method="PUT", body=edit)
        call(path, "operator", 409, method="PUT", body=edit)
        self.assertEqual(call(exact)["records"], [planned])
        self.assertEqual(call(exact)["attendees"], 0)
        self.assertEqual(call(exact + keyword)["records"], [])
        self.assertEqual(call(partial)["attendees"], 8)

    def test_project_filters_with_demo_roles(self):
        self.check_filters(local=False)

    def test_project_filters_with_local_accounts(self):
        self.check_filters(local=True)


if __name__ == "__main__":
    unittest.main()
