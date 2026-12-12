"""用独立的虚构样例库在回环随机端口复验统一入口。"""
import json
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import server
from domain import Problem
from modules import organization


class QuietHandler(server.Handler):
    def log_message(self, *args):
        pass


class OrganizationHttpTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "organization.sqlite"
        self.initialize()
        http = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        self.addCleanup(http.server_close)
        http.db_path = self.path
        self.address = http.server_address
        thread = threading.Thread(target=http.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(http.shutdown)

    def initialize(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.row_factory = sqlite3.Row
            organization.initialize(db)

    def request(self, suffix="", method="GET", body=None, role="operator", sid="S1"):
        with closing(HTTPConnection(*self.address, timeout=5)) as conn:
            path = f"/api/stations/{sid}/organization{suffix}"
            conn.request(method, path, json.dumps(body) if body is not None else None,
                         {"X-Demo-Role": role, "Content-Type": "application/json"})
            response = conn.getresponse()
            return response.status, json.load(response)

    def test_scope_and_reopen(self):
        status, snapshot = self.request()
        self.assertEqual(200, status)
        self.assertEqual(403, self.request(sid="S2")[0])
        self.assertEqual(200, self.request(sid="S2", role="manager")[0])
        proposal = dict(snapshot["baseline"], version=1, departmentIds=["S1-DATA"])
        self.assertEqual(403, self.request("/draft", "PUT", proposal, "manager")[0])
        self.assertEqual(403, self.request("/draft", "PUT", proposal, "reviewer")[0])
        self.assertEqual(404, self.request("/menus?roleId=S2-R-OPS")[0])
        expected = self.request("/preview", "POST", proposal)[1]
        status, saved = self.request("/draft", "PUT", proposal)
        self.assertEqual(200, status)
        self.assertEqual(dict(expected, version=2), saved["preview"])
        self.initialize()
        self.assertEqual((200, saved), self.request(role="reviewer"))
        self.assertEqual(403, self.request(sid="S2")[0])
        self.assertIsNone(self.request(role="manager", sid="S2")[1]["draft"])

    def test_competing_profile_and_draft_writes(self):
        plan = dict(self.request()[1]["baseline"], version=1, departmentIds=[])
        user = dict(version=1, enabled=False, roleIds=[])
        with ThreadPoolExecutor(max_workers=2) as pool:
            requests = [pool.submit(self.request, "/users/S1-U01", "PUT", user),
                        pool.submit(self.request, "/draft", "PUT", plan)]
        results = [r.result() for r in requests]
        self.assertEqual([200, 409], sorted(status for status, data in results))
        winner = next(data for status, data in results if status == 200)
        self.assertEqual(2, winner["version"])
        self.assertEqual((200, winner), self.request())
        code, entries = self.request("/history")
        self.assertEqual(200, code)
        self.assertEqual([winner["version"]], [entry["version"] for entry in entries])

    def test_history_and_station_intersection_at_business_boundary(self):
        # 只用统一入口提供的角色和额外站点范围，无需连接身份服务。
        with closing(sqlite3.connect(self.path)) as db, db:
            db.row_factory = sqlite3.Row
            path = "/api/stations/S1/organization"
            body = dict(version=1, name="样例晨星", enabled=False, roleIds=[])
            for actor, allowed, method, suffix in (
                    ("manager", ["S2"], "GET", "/history"),
                    ("operator", ["S2"], "PUT", "/users/S1-U01"),
                    ("reviewer", ["S1"], "PUT", "/users/S1-U01"),
                    ("manager", ["S1"], "PUT", "/users/S1-U01")):
                with self.assertRaises(Problem) as exc:
                    server.route(db, method, urlsplit(path + suffix), actor, body, allowed)
                self.assertEqual(403, exc.exception.status)
            saved = server.route(db, "PUT", urlsplit(path + "/users/S1-U01"), "operator", body, ["S1"])
            self.assertEqual(2, saved["version"])
        self.assertEqual((200, []), self.request("/history", role="manager", sid="S2"))
        code, records = self.request("/users/S1-U01/history", role="reviewer")
        self.assertEqual(200, code)
        self.assertEqual(1, len(records))
        self.assertEqual("样例晨星", records[0]["after"]["name"])
        self.assertEqual(403, self.request("/history", sid="S2")[0])
        self.assertEqual(404, self.request("/users/S2-U01/history")[0])
        self.assertEqual((200, []), self.request("/users?enabled=true&roleId=S1-R-OPS"))
        self.assertEqual(400, self.request("/roles?createdFrom=bad")[0])


if __name__ == "__main__":
    unittest.main()
