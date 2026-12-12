"""通过实际本机 HTTP 服务核对独立的虚构身份和站点。"""
import json
import secrets
import tempfile
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path

from domain import Problem
from identity import create_account
from server import REGISTRY, create_server


class AccountServerTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.accounts = Path(tmp.name) / "accounts.sqlite"
        self.business = Path(tmp.name) / "business.sqlite"
        self.demo = Path(tmp.name) / "demo.sqlite"

    def start(self, local=True):
        server = (create_server(self.business, accounts_path=self.accounts)
                  if local else create_server(self.demo))
        thread = threading.Thread(target=server.serve_forever, args=(0.03,), daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.port = server.server_port

    def request(self, path, token=None, *, method="GET", body=None, headers=None, status=200):
        headers = dict(headers or {})
        if token:
            headers["Authorization"] = "Bearer " + token
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request(method, "/api/" + path, body, headers)
            response = client.getresponse()
            data = response.read()
        self.assertEqual(response.status, status, (method, path))
        if method == "OPTIONS":
            return response.headers
        if response.headers.get_content_type() == "application/json":
            return json.loads(data)
        return data.decode("utf-8-sig")

    def login(self, role, station):
        body = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
        create_account(self.accounts, body["username"], body["password"], role, [station])
        result = self.request("login", method="POST", body=body)
        self.assertEqual((result["role"], result["stations"]), (role, [station]))
        self.assertNotIn("password", result)
        return result["token"]

    def test_independent_accounts(self):
        self.start()
        self.request("stations", status=401)
        operator = self.login("operator", "S1")
        manager = self.login("manager", "S2")
        for token, site, other in [(operator, "S1", "S2"), (manager, "S2", "S1")]:
            self.assertEqual([s["id"] for s in self.request("stations", token)], [site])
            base = "stations/" + site + "/"
            other_base = "stations/" + other + "/"
            device = self.request(base + "devices", token)[0]
            self.assertEqual(self.request(base + "devices/" + device["id"], token), device)
            self.assertIn(site, self.request(base + "attachments/" + device["attachmentId"], token))
            export = self.request(base + "export?month=2026-11", token).splitlines()[1:]
            self.assertEqual(len(export), 30)
            self.assertTrue(all(line.startswith(site + ",") for line in export))
            for path in ["devices", "devices/" + other + "-D1", "attachments/" + other + "-F1",
                         "energy", "export", "tasks", *REGISTRY]:
                self.request(other_base + path, token, status=403)
            self.request(other_base + "tasks", token, method="POST",
                         body={"planId": other + "-P1"}, status=403)
        self.request("stations/S2/tasks", manager, method="POST", body={"planId": "S2-P1"}, status=403)
        self.assertEqual(self.request("stations/S2/tasks", manager), [])
        self.assertEqual(self.request("stations/S1/tasks", operator), [])
        self.request("stations", operator, headers={"X-Demo-Role": "manager"}, status=403)
        self.assertTrue(self.request("logout", operator, method="POST", body={})["ok"])
        self.request("stations", operator, status=401)
        self.assertEqual(self.request("stations", manager)[0]["id"], "S2")

    def test_login_cors_and_demo_mode(self):
        self.start()
        origin = "http://127.0.0.1:3101"
        headers = self.request("login", method="OPTIONS", headers={"Origin": origin}, status=204)
        self.assertEqual(headers["Access-Control-Allow-Origin"], origin)
        self.assertIn("Authorization", headers["Access-Control-Allow-Headers"])
        self.assertNotIn("X-Demo-Role", headers["Access-Control-Allow-Headers"])
        self.request("login", method="OPTIONS", headers={"Origin": "http://localhost:5180"}, status=403)
        self.start(local=False)
        self.request("login", method="POST", body={}, status=404)
        self.request("stations", secrets.token_urlsafe(32), status=403)
        self.assertEqual([s["id"] for s in self.request("stations")], ["S1"])

    def test_distinct_storage_and_restart(self):
        with create_server(self.business, accounts_path=self.accounts):
            pass
        with create_server(self.business, accounts_path=self.accounts):
            pass
        with create_server(self.demo):
            pass
        for business, accounts in [(self.business, None), (self.accounts, None),
                                   (self.demo, self.accounts), (self.business, self.business),
                                   (self.business, self.demo)]:
            with self.assertRaises(Problem), create_server(business, accounts_path=accounts):
                pass
