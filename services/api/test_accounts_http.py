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
from identity import AccountDirectory, create_account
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

    def test_screen_is_a_separate_manager_session(self):
        self.start()
        origin = {"Origin": "http://127.0.0.1:3102"}
        login = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
        create_account(self.accounts, login["username"], login["password"], "manager", ["S2"])
        headers = self.request("login", method="OPTIONS", headers=origin, status=204)
        self.assertEqual(headers["Access-Control-Allow-Origin"], origin["Origin"])
        self.assertIn("POST", headers["Access-Control-Allow-Methods"])
        self.assertNotIn("PUT", headers["Access-Control-Allow-Methods"])
        self.assertNotIn("X-Demo-Role", headers["Access-Control-Allow-Headers"])
        self.request("login", method="POST", body=login, headers={"Origin": "http://127.0.0.1:5173"}, status=403)
        self.request("login", method="POST", body=login, headers={**origin, "X-Demo-Role": "manager"}, status=403)
        self.request("stations", headers=origin, status=401)
        screen = self.request("login", method="POST", body=login, headers=origin)["token"]
        admin = self.request("login", method="POST", body=login)["token"]
        self.assertTrue(screen != admin)
        self.request("stations", admin, headers=origin, status=401)
        self.request("stations", screen, status=401)
        self.request("logout", admin, method="POST", body={}, headers=origin, status=401)
        self.request("logout", screen, method="POST", body={}, status=401)
        self.assertEqual([s["id"] for s in self.request("stations", screen, headers=origin)], ["S2"])
        for path in ("energy?month=2026-11", "devices", "devices/S2-D5", "reports/annual?year=2026",
                     "inspections/execution?year=2026&startMonth=1&endMonth=12&taskType=all",
                     "inspections/report?year=2026", "production/tasks?year=2026", "defects/stats?month=2026-11"):
            self.request("stations/S2/" + path, screen, headers=origin)
            self.request("stations/S1/" + path, screen, headers=origin, status=403)
        for path in ("trial-access", "stations/S2/export?month=2026-11", "stations/S2/defects",
                     "stations/S2/devices/S2-D5/photos", "reports/comparison"):
            self.request(path, screen, headers=origin, status=403)
        self.request("stations/S2/energy", method="OPTIONS", headers={
            **origin, "Access-Control-Request-Method": "PUT"}, status=403)
        for method in ("PUT", "POST"):
            self.request("stations/S2/energy", screen, method=method, body={}, headers=origin, status=403)
        self.request("logout", screen, method="POST", body={}, headers=origin)
        self.request("stations", screen, headers=origin, status=401)
        self.request("stations", admin)
        self.start(local=False)
        self.request("login", method="OPTIONS", headers=origin, status=403)
        self.request("stations", headers=origin, status=403)

    def test_screen_rechecks_scope_and_role_on_subsequent_reads(self):
        self.start()
        body = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
        create_account(self.accounts, body["username"], body["password"], "manager", ["S1", "S2"])
        directory = AccountDirectory(self.accounts)
        origin = {"Origin": "http://127.0.0.1:3102"}
        session = self.request("login", method="POST", headers=origin, body=body)
        actor = session["actorId"]
        old = session["token"]
        self.assertEqual(len(self.request("stations", old, headers=origin)), 2)
        directory.update(actor, 1, role="manager", stations=["S2"])
        self.request("stations/S1/devices", old, headers=origin, status=401)
        self.request("stations/S2/devices", old, headers=origin, status=401)
        new = self.request("login", method="POST", headers=origin, body=body)["token"]
        self.assertEqual([s["id"] for s in self.request("stations", new, headers=origin)], ["S2"])
        directory.update(actor, 2, role="operator", stations=["S1"])
        self.request("stations", new, headers=origin, status=401)
        self.request("login", method="POST", headers=origin, body=body, status=403)

    def test_screen_denies_other_roles_before_creating_a_session(self):
        self.start()
        for role in ("operator", "reviewer"):
            body = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
            create_account(self.accounts, body["username"], body["password"], role, ["S1"])
            result = self.request("login", method="POST", body=body, status=403,
                                  headers={"Origin": "http://127.0.0.1:3102"})
            self.assertNotIn("token", result)
            token = self.request("login", method="POST", body=body)["token"]
            self.request("stations", token)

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
