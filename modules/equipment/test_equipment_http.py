"""隔离实例使用真实 HTTP 处理器、临时库和系统分配的回环端口。"""
import json
import secrets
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
from identity import create_account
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


class ImportHttpTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def start_service(self, accounts=None):
        self.http = server.create_server(self.root / "data.sqlite", accounts_path=accounts)
        self.http.RequestHandlerClass = QuietHandler
        self.addCleanup(self.http.server_close)
        worker = Thread(target=self.http.serve_forever, args=(0.05,), daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.http.shutdown)

    def request(self, path, headers, body=None):
        with closing(HTTPConnection(*self.http.server_address, timeout=5)) as conn:
            conn.request("GET" if body is None else "POST", "/api/" + path,
                         json.dumps(body, ensure_ascii=False).encode() if body is not None else None,
                         {**headers, "Content-Type": "application/json"})
            response = conn.getresponse()
            if response.getheader("Content-Type").startswith("text/csv"):
                self.assertIn("attachment", response.getheader("Content-Disposition"))
                return response.status, response.read().decode("utf-8")
            return response.status, json.load(response)

    def test_import_concurrent_confirm(self):
        self.start_service()
        headers = {"X-Demo-Role": "operator"}
        base = "stations/S1/equipment/imports"
        code, text = self.request(base + "/template", headers)
        self.assertEqual(code, 200)
        code, preview = self.request(base + "/preview", headers, dict(csv=text))
        self.assertEqual(code, 200)
        body = dict(csv=text, version=preview["version"])

        def confirm(_):
            return self.request(base + "/confirm", headers, body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = dict(pool.map(confirm, range(2)))
        self.assertEqual(set(results), {200, 409})
        self.assertEqual(len(self.request(base, headers)[1]["items"]), 1)
        self.assertEqual(len(self.request("stations/S1/equipment/tools", headers)[1]["items"]), 6)
        self.assertEqual(self.request(base + "/" + results[200]["id"], headers), (200, results[200]))

    def test_import_account_mode(self):
        accounts = self.root / "identity.sqlite"
        self.start_service(accounts)

        def sign_in(role, sid):
            body = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(24))
            create_account(accounts, body["username"], body["password"], role, [sid])
            status, result = self.request("login", {}, body)
            self.assertEqual(status, 200)
            return {"Authorization": "Bearer " + result["token"]}

        operator = sign_in("operator", "S1")
        manager = sign_in("manager", "S2")
        reviewer = sign_in("reviewer", "S1")
        base = "stations/S1/equipment/imports"
        self.assertEqual(self.request(base, {})[0], 401)
        self.assertEqual(self.request(base, {"X-Demo-Role": "operator"})[0], 403)
        status, text = self.request(base + "/template", operator)
        self.assertEqual(status, 200)
        status, preview = self.request(base + "/preview", operator, dict(csv=text))
        self.assertEqual(status, 200)
        body = dict(csv=text, version=preview["version"])
        self.assertEqual(self.request(base + "/confirm", reviewer, body)[0], 403)
        status, batch = self.request(base + "/confirm", operator, body)
        self.assertEqual(status, 200)
        self.assertEqual(self.request(base + "/" + batch["id"], reviewer), (200, batch))
        self.assertEqual(self.request(base, manager)[0], 403)
        other = "stations/S2/equipment/imports"
        self.assertEqual(self.request(other, manager)[1]["items"], [])
        self.assertEqual(self.request(other + "/" + batch["id"], manager)[0], 404)
        self.assertEqual(self.request(other + "/preview", manager, dict(csv=text))[0], 403)
        self.assertEqual(self.request(other + "/template", operator)[0], 403)
