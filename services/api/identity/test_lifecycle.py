"""只在新建临时库中验证虚构账号的启停、岗位、版本和业务会话。"""
import hashlib
import secrets
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier
from unittest.mock import patch

from domain import Problem
from identity import AccountDirectory, Identity, create_account, test_business
from identity.test_identity import credentials, header


class DirectoryTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "accounts.sqlite"
        self.body = credentials()

    def rejected(self, status, func, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            func(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        message = str(caught.exception)
        self.assertFalse(any(value in message for value in self.body.values()))
        return message

    def test_existing_account_database_only(self):
        self.rejected(404, AccountDirectory, self.path)
        self.assertFalse(self.path.exists())
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("CREATE TABLE daily(kwh INTEGER)")
            self.rejected(400, AccountDirectory, self.path)
            self.assertEqual(db.execute("SELECT name FROM sqlite_master").fetchall(), [("daily",)])
        empty = self.path.with_name("empty.sqlite")
        Identity(empty)
        self.assertEqual(AccountDirectory(empty).list(), [])

    def test_upgrade_with_existing_actor_and_minimal_history(self):
        create_account(self.path, **self.body, role="manager", stations=["S2"])
        actor = Identity(self.path).login(self.body)["actorId"]
        # 仅在本例临时库构造已有编号、尚无版本表的旧格式。
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("DROP TABLE identity_versions")
            original = db.execute("SELECT * FROM identity_accounts").fetchall()
        directory = AccountDirectory(self.path)
        v1 = dict(actorId=actor, enabled=True, role="manager", stations=["S2"], version=1)
        self.assertEqual(directory.list(), [v1])
        self.assertEqual(directory.history(actor), [dict(v1, changedAt=None)])
        self.assertEqual(directory.get(actor), v1)
        directory.get(actor)["stations"].append("S1")
        self.assertEqual(directory.get(actor), v1)
        v2 = directory.update(actor, 1, role="manager", stations=["S2", "S1", "S1"])
        self.assertEqual(v2, dict(v1, stations=["S1", "S2"], version=2))
        v3 = directory.update(actor, 2, enabled=False, role="reviewer", stations=["S1"])
        self.assertEqual(v3, dict(v1, role="reviewer", stations=["S1"], version=3, enabled=False))
        reopened = AccountDirectory(self.path)
        self.assertEqual(reopened.list(), [v3])
        history = reopened.history(actor)
        self.assertEqual(len(history), 3)
        for row, expected in zip(history, (v3, v2, v1)):
            stamp = row.pop("changedAt")
            if row["version"] > 1:
                self.assertTrue(stamp.endswith("+08:00"))
            self.assertEqual(row, expected)
        with closing(sqlite3.connect(self.path)) as db:
            self.assertTrue(original == db.execute("SELECT * FROM identity_accounts").fetchall())
        auth = Identity(self.path)
        blocked = self.rejected(401, auth.login, self.body)
        self.assertEqual(blocked, self.rejected(401, auth.login, credentials()))
        reopened.update(actor, 3, enabled=True)
        login = auth.login(self.body)
        self.assertEqual((login["actorId"], login["role"], login["stations"]),
                         (actor, "reviewer", ["S1"]))

    def test_invalid_changes_do_not_touch_sessions_or_versions(self):
        create_account(self.path, **self.body, role="operator", stations=["S1"])
        auth = Identity(self.path)
        login = auth.login(self.body)
        actor = login["actorId"]
        directory = AccountDirectory(self.path)
        unknown = secrets.token_hex(16)
        for read in (directory.get, directory.history):
            self.rejected(404, read, unknown)
            self.rejected(400, read, self.body["username"])
        self.rejected(404, directory.update, unknown, 1, enabled=False)
        self.rejected(400, directory.update, self.body["username"], 1, enabled=False)
        for version in (False, True, 1.0, "1", None, 0, -1):
            self.rejected(400, directory.update, actor, version, enabled=False)
        for change in ({}, dict(enabled=True), dict(enabled=0), dict(enabled=None),
                       dict(role="manager"), dict(stations=["S2"]),
                       dict(role="reviewer", stations=["S2"]),
                       dict(role="manager", stations=[]), dict(role="manager", stations=["S3"]),
                       dict(role="unknown", stations=["S1"]),
                       dict(enabled=False, role="operator", stations=["S1", "S2"])):
            self.rejected(400, directory.update, actor, 1, **change)
        self.rejected(409, directory.update, actor, 2, enabled=False)
        self.assertEqual(len(directory.history(actor)), 1)
        self.assertEqual(auth.current(header(login))["role"], "operator")

    def test_upgrade_previous_version_table_keeps_history_and_default_menu(self):
        create_account(self.path, **self.body, role="operator", stations=["S1"])
        actor = Identity(self.path).login(self.body)["actorId"]
        directory = AccountDirectory(self.path)
        directory.update(actor, 1, role="manager", stations=["S2"])
        before = directory.history(actor)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("ALTER TABLE identity_versions RENAME TO original")
            db.execute("""CREATE TABLE identity_versions AS
                          SELECT actor_id,version,enabled,role,stations,changed_at FROM original""")
            db.execute("DROP TABLE original")
        upgraded = AccountDirectory(self.path)
        self.assertEqual(upgraded.history(actor), before)
        self.assertNotIn("hiddenPages", Identity(self.path).login(self.body))
        upgraded.update(actor, 2, hidden_pages=["tickets"])
        self.assertEqual(Identity(self.path).login(self.body)["hiddenPages"], ["tickets"])
        self.assertEqual(AccountDirectory(self.path).history(actor)[1:], before)

    def test_two_writers_with_same_version(self):
        create_account(self.path, **self.body, role="operator", stations=["S1"])
        actor = Identity(self.path).login(self.body)["actorId"]
        gate = Barrier(2, timeout=10)

        def write(change):
            directory = AccountDirectory(self.path)
            gate.wait()
            try:
                return directory.update(actor, 1, **change)
            except Problem as error:
                return error.status

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(write, [dict(enabled=False), dict(role="manager", stations=["S2"])]))
        directory = AccountDirectory(self.path)
        self.assertCountEqual(results, [409, directory.get(actor)])
        self.assertEqual([r["version"] for r in directory.history(actor)], [2, 1])

    def test_disable_while_login_in_progress(self):
        create_account(self.path, **self.body, role="operator", stations=["S1"])
        directory = AccountDirectory(self.path)
        actor = directory.list()[0]["actorId"]
        derive = hashlib.pbkdf2_hmac

        def interrupted(*args):
            result = derive(*args)
            directory.update(actor, 1, enabled=False)
            return result

        with patch("identity._accounts.hashlib.pbkdf2_hmac", side_effect=interrupted):
            self.rejected(401, Identity(self.path).login, self.body)


class LifecycleHTTPTest(unittest.TestCase):
    # 服务在独立进程使用同一份临时账号库。管理操作只在测试进程中调用。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def login(self, body, slot, role, sites):
        result = self.request(None, "/login", body)
        self.assertEqual(set(result), {"actorId", "username", "role", "stations", "expiresAt", "token"})
        self.assertEqual((result["role"], result["stations"]), (role, sites))
        self.headers[slot] = {"Authorization": header(result)}
        self.assertEqual([row["id"] for row in self.request(slot, "/stations")], sites)
        return result["actorId"]

    def test_revoke_all_sessions_of_only_the_changed_actor(self):
        body = credentials()
        create_account(self.accounts, **body, role="operator", stations=["S1"])
        directory = AccountDirectory(self.accounts)
        before = directory.list()
        with self.service():
            actor = self.login(body, "first", "operator", ["S1"])
            self.assertEqual(self.login(body, "second", "operator", ["S1"]), actor)
            directory.update(actor, 1, enabled=False)
            self.request("first", "/stations/S1/devices", status=401)
            self.request(None, "/login", body, 401)
            self.request("operator", "/stations/S1/devices")
            directory.update(actor, 2, enabled=True)
            # 第二个会话在停用期间没有请求，恢复到相同的岗位也不能继续使用。
            self.request("second", "/stations", status=401)
            self.assertEqual(self.login(body, "new", "operator", ["S1"]), actor)
            directory.update(actor, 3, role="manager", stations=["S2"])
            self.request("new", "/stations/S1/devices", status=401)
            self.assertEqual(self.login(body, "changed", "manager", ["S2"]), actor)
            self.request("changed", "/stations/S2/devices")
            self.request("changed", "/stations/S1/devices", status=403)
            self.request("changed", "/stations/S2/tasks", {"planId": "S2-P1"}, 403)
            self.request("operator", "/stations/S1/devices")
            self.request("manager", "/stations/S2/devices")
            directory.update(actor, 4, role="manager", stations=["S1"])
            self.request("changed", "/stations/S2/devices", status=401)
            self.assertEqual(self.login(body, "narrow", "manager", ["S1"]), actor)
            self.request("narrow", "/stations/S2/devices", status=403)
            self.request("manager", "/stations/S2/devices")
            directory.update(actor, 5, enabled=False)
        with self.service():
            self.request(None, "/login", body, 401)
            directory.update(actor, 6, enabled=True)
            self.assertEqual(self.login(body, "restored", "manager", ["S1"]), actor)
        with self.service():
            self.assertEqual(self.login(body, "restarted", "manager", ["S1"]), actor)
            self.request("restarted", "/stations/S2/devices", status=403)
            self.request("operator", "/stations/S1/devices")
        peers = [row for row in before if row["actorId"] != actor]
        self.assertEqual([r for r in directory.list() if r["actorId"] != actor], peers)
        for peer in peers:
            self.assertEqual(len(directory.history(peer["actorId"])), 1)
        self.assertEqual([r["version"] for r in directory.history(actor)], list(range(7, 0, -1)))
        with closing(sqlite3.connect(self.business)) as db:
            self.assertIsNone(db.execute("SELECT name FROM sqlite_master WHERE name='identity_versions'").fetchone())
