"""临时库与独立回环端口，验证实际 HTTP 响应及写入冲突。"""

import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

import server
from domain import Problem


class TerminalHttpTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db_path = Path(temp.name) / "demo.sqlite"
        http = server.create_server(self.db_path)
        self.address = http.server_address
        thread = Thread(target=http.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(http.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(http.shutdown)

    def request(self, method, tail="", body=None, role="operator", *, resource="terminals"):
        with closing(HTTPConnection(*self.address, timeout=5)) as client:
            client.request(method, "/api/stations/S1/" + resource + tail,
                           json.dumps(body) if body else None,
                           {"X-Demo-Role": role, "Content-Type": "application/json"})
            response = client.getresponse()
            data = response.read()
            if response.getheader("Content-Type").startswith("text/csv"):
                self.assertIn("S1-terminals.csv", response.getheader("Content-Disposition"))
                return response.status, data.decode("utf-8-sig")
            return response.status, json.loads(data)

    def terminal_changes(self):
        status, page = self.request("GET", "?resource=terminal", role="manager", resource="activity")
        self.assertEqual(status, 200)
        self.assertIsNone(page["nextBefore"])
        return [(row["action"], row["subjectId"], row["version"]) for row in reversed(page["items"])]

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
        self.assertEqual(self.terminal_changes(), [
            ("新增终端", created["id"], 1), ("修订终端档案", created["id"], 2),
            ("启用终端", created["id"], 3)])

    def test_account_station_intersection_at_route(self):
        # 仅核对服务传入的授权集合与业务角色，不创建或访问登录主体。
        with closing(sqlite3.connect(self.db_path)) as db, db:
            db.row_factory = sqlite3.Row

            def call(sid, tail, role, allowed, body=None):
                url = urlsplit(f"/api/stations/{sid}/terminals/{tail}")
                return server.route(db, "PUT" if body else "GET", url, role, body or {}, allowed)

            self.assertTrue(call("S2", "people", "manager", {"S2"}))
            change = dict(personId="S1-W1", version=1, confirmed=True)
            for sid, tail, role, allowed, body in (
                ("S1", "people", "manager", {"S2"}, None),
                ("S1", "S1-T1", "manager", {"S2"}, None),
                ("S1", "S1-T1/binding", "operator", set(), change),
                ("S1", "S1-T1/binding", "manager", {"S1"}, change),
                ("S2", "S2-T1/binding", "operator", {"S2"}, change),
            ):
                with self.assertRaises(Problem) as exc:
                    call(sid, tail, role, allowed, body)
                self.assertEqual(exc.exception.status, 403)
            result = call("S1", "S1-T1/binding", "operator", {"S1"}, change)
            self.assertEqual(result["boundPerson"]["id"], change["personId"])

    def test_concurrent_registration_and_binding_race(self):
        def race(requests):
            with ThreadPoolExecutor(max_workers=2) as pool:
                tasks = [pool.submit(self.request, *args) for args in requests]
                return sorted(task.result()[0] for task in tasks)

        fields = dict(name="虚构备用终端", taskType="production")
        self.assertEqual(race([("POST", "", dict(fields, code=code))
                               for code in ("pad-same", " PAD-SAME ")]), [200, 400])
        registered = self.request("GET", "?code=PAD-SAME")[1]
        self.assertEqual(len(registered), 1)
        path = "/S1-T1"
        first, second = self.request("GET", "/people")[1][:2]
        bind = dict(version=1, confirmed=True, personId=first["id"])
        self.assertEqual(self.request("PUT", path + "/binding", bind)[0], 200)
        self.assertEqual(race([
            ("PUT", path + "/binding", dict(bind, version=2, personId=second["id"])),
            ("PUT", path + "/status", dict(status="disabled", version=2, confirmed=True)),
        ]), [200, 409])
        item = self.request("GET", path)[1]
        self.assertEqual(item["version"], 3)
        active = [entry for entry in item["bindingHistory"] if not entry["endedAt"]]
        if item["status"] == "disabled":
            self.assertIsNone(item["boundPerson"])
            self.assertEqual(active, [])
        else:
            self.assertEqual(item["boundPerson"], second)
            self.assertEqual([row["personId"] for row in active], [second["id"]])
        winner = "停用终端" if item["status"] == "disabled" else "调整终端绑定"
        self.assertEqual(self.terminal_changes(), [
            ("新增终端", registered[0]["id"], 1), ("调整终端绑定", item["id"], 2),
            (winner, item["id"], 3)])

    def test_failed_reassignment_rolls_back_old_binding_and_version(self):
        path = "/S1-T1/binding"
        before = self.request("PUT", path, dict(personId="S1-W1", version=1, confirmed=True))
        self.assertEqual(before[0], 200)
        with closing(sqlite3.connect(self.db_path)) as db, db:
            db.execute("""
                CREATE TRIGGER terminals_test_failure BEFORE INSERT ON terminals_bindings
                BEGIN SELECT RAISE(ABORT, '模拟写入失败'); END
            """)
        status, _ = self.request("PUT", path, dict(personId="S1-W2", version=2, confirmed=True))
        self.assertEqual(status, 503)
        self.assertEqual(self.request("GET", "/S1-T1"), before)
        self.assertEqual(self.terminal_changes(), [("调整终端绑定", before[1]["id"], 2)])
