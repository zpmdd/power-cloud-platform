"""仅用随机生成的虚构账号和独立临时库验证本机身份接口。"""
import hashlib
import io
import json
import os
import re
import secrets
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from threading import Barrier
from unittest.mock import patch

import testkit
from database import connect, session
from domain import Problem, SCOPES
from identity import Identity, create_account
from identity.__main__ import main


def tables(config):
    # 直接观察未初始化库，避免检查本身创建用途标记。
    with closing(connect(config)) as raw, closing(raw.cursor()) as cursor:
        cursor.execute("SHOW TABLES")
        return {name for name, in cursor.fetchall()}


def credentials():
    return dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))


def header(result):
    return "Bearer " + result["token"]


class IdentityTest(unittest.TestCase):
    def setUp(self):
        self.accounts = testkit.fresh(self)
        self.body = credentials()

    def problem(self, status, func, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            func(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        return str(caught.exception)

    def create(self, role="operator", stations=("S1",)):
        create_account(self.accounts, **self.body, role=role, stations=stations)

    def test_no_defaults_or_sensitive_errors(self):
        identity = Identity(self.accounts)
        with session(self.accounts, "identity") as db:
            self.assertEqual(db.execute("SELECT count(*) FROM identity_accounts").fetchone()[0], 0)
        missing = self.problem(401, identity.login, self.body)
        self.create()
        wrong = dict(self.body, password=secrets.token_urlsafe(32))
        self.assertEqual(missing, self.problem(401, identity.login, wrong))
        self.assertFalse(any(value in missing for value in wrong.values()))

    def test_salt_persistence_and_process_local_sessions(self):
        self.create()
        create_account(self.accounts, secrets.token_hex(12), self.body["password"], "reviewer", ["S1"])
        with session(self.accounts, "identity") as db:
            rows = db.execute("SELECT salt,password_hash FROM identity_accounts").fetchall()
        self.assertEqual(len({salt for salt, _ in rows}), 2)
        self.assertEqual(len({digest for _, digest in rows}), 2)
        login = Identity(self.accounts).login(self.body)
        with session(self.accounts, "identity") as db:
            data = repr(testkit.contents(db))
        self.assertFalse(self.body["password"] in data or login["token"] in data)
        restarted = Identity(self.accounts)
        self.problem(401, restarted.current, header(login))
        again = restarted.login(self.body)
        self.assertEqual(again["role"], "operator")
        self.assertTrue(again["actorId"] == login["actorId"])

    def test_login_and_current_use_only_granted_stations(self):
        self.create("manager", {"S2"})
        identity = Identity(self.accounts)
        result = identity.login(self.body)
        self.assertEqual(set(result), {"username", "role", "stations", "token", "expiresAt", "actorId"})
        self.assertTrue(re.fullmatch(r"[0-9a-f]{32}", result["actorId"]))
        auth = header(result)
        self.assertEqual(result["stations"], ["S2"])
        self.assertTrue(result["username"] == self.body["username"])
        self.assertEqual(result["role"], "manager")
        result.pop("token")
        view = identity.current(auth)
        self.assertTrue(view == result)
        result["stations"].append("S1")
        view["stations"].clear()
        view["actorId"] = None
        self.assertTrue(identity.current(auth)["actorId"] == result["actorId"])
        self.assertEqual(identity.current(auth)["stations"], ["S2"])

    def test_actor_id_is_independent_of_username_and_session(self):
        self.create()
        peer = credentials()
        create_account(self.accounts, **peer, role="operator", stations=["S1"])
        identity = Identity(self.accounts)
        first = identity.login(self.body)
        identity.logout(header(first))
        again = identity.login(self.body)
        self.assertTrue(first["token"] != again["token"])
        self.assertTrue(first["actorId"] == again["actorId"])
        self.assertTrue(first["actorId"] != identity.login(peer)["actorId"])
        other = testkit.fresh(self)
        create_account(other, **self.body, role="operator", stations=["S1"])
        self.assertTrue(Identity(other).login(self.body)["actorId"] != first["actorId"])

    def test_concurrent_upgrade_preserves_legacy_accounts(self):
        self.check_upgrade(concurrent=True)

    def test_upgrade_and_reopen_preserve_legacy_accounts(self):
        self.check_upgrade(concurrent=False)

    def check_upgrade(self, *, concurrent):
        accounts = [(self.body, "manager", ["S2"]), (credentials(), "reviewer", ["S1"])]
        with session(self.accounts, "identity", prepare=True) as db:
            db.execute("""
                CREATE TABLE identity_accounts(
                    username TEXT PRIMARY KEY NOT NULL, role TEXT NOT NULL,
                    stations TEXT NOT NULL, salt BLOB NOT NULL,
                    iterations INTEGER NOT NULL, password_hash BLOB NOT NULL)
            """)
            for body, role, sites in accounts:
                salt = secrets.token_bytes(16)
                digest = hashlib.pbkdf2_hmac("sha256", body["password"].encode(), salt, 600_000)
                db.execute("INSERT INTO identity_accounts VALUES(?,?,?,?,?,?)",
                           (body["username"], role, json.dumps(sites), salt, 600_000, digest))
            before = db.execute("SELECT * FROM identity_accounts ORDER BY username").fetchall()

        gate = Barrier(2, timeout=10) if concurrent else None

        def open_and_login():
            if gate:
                gate.wait()
            identity = Identity(self.accounts)
            ids = []
            for body, role, sites in accounts:
                login = identity.login(body)
                view = identity.current(header(login))
                self.assertEqual((view["role"], view["stations"]), (role, sites))
                self.assertTrue(view["actorId"] == login["actorId"])
                self.assertTrue(re.fullmatch(r"[0-9a-f]{32}", view["actorId"]))
                ids.append(view["actorId"])
            return ids

        if concurrent:
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(open_and_login) for _ in range(2)]
                first, second = [future.result() for future in futures]
        else:
            first, second = open_and_login(), open_and_login()
        self.assertTrue(first == second)
        self.assertEqual(len(set(first)), len(accounts))
        with session(self.accounts, "identity") as db:
            self.assertTrue(before == db.execute(
                "SELECT * FROM identity_accounts ORDER BY username").fetchall())
            self.assertEqual(db.execute("SELECT count(*) FROM identity_actors").fetchone()[0], 2)
            self.assertEqual(db.execute(
                "SELECT version,changed_at FROM identity_versions").fetchall(), [(1, None), (1, None)])

    def test_actor_collision_does_not_replace_or_partially_create_accounts(self):
        self.create()
        identity = Identity(self.accounts)
        original = identity.login(self.body)["actorId"]
        peer = credentials()
        with patch("identity._accounts.secrets.token_hex", return_value=original):
            self.problem(503, create_account, self.accounts, **peer, role="operator", stations=["S1"])
        replacement = secrets.token_hex(16)
        with patch("identity._accounts.secrets.token_hex", side_effect=[original, replacement]):
            create_account(self.accounts, **peer, role="operator", stations=["S1"])
        self.assertTrue(identity.login(peer)["actorId"] == replacement)
        self.assertTrue(identity.login(self.body)["actorId"] == original)

    def test_scope_at_creation_and_login(self):
        for role, sites in [("operator", ["S2"]), ("reviewer", ["S1", "S2"]),
                            ("manager", []), ("manager", "S1"), ("manager", [None]),
                            (None, ["S1"]), ([], ["S1"])]:
            self.problem(400, self.create, role, sites)
        self.assertFalse(tables(self.accounts))
        self.create("manager", ["S2", "S1", "S2"])
        identity = Identity(self.accounts)
        self.assertEqual(identity.login(self.body)["stations"], ["S1", "S2"])
        with patch.dict(SCOPES, manager={"S1"}):
            self.problem(401, identity.login, self.body)

    def test_duplicate_creation_preserves_original_account(self):
        self.create()
        self.problem(409, create_account, self.accounts, self.body["username"],
                     secrets.token_urlsafe(32), "manager", ["S2"])
        result = Identity(self.accounts).login(self.body)
        self.assertEqual((result["role"], result["stations"]), ("operator", ["S1"]))

    def test_invalid_login_body(self):
        identity = Identity(self.accounts)
        for body in (None, [], {}, dict(self.body, role="manager"), dict(self.body, stations=["S2"]),
                     dict(self.body, actorId=secrets.token_hex(16)),
                     dict(self.body, username=[]), dict(self.body, username=" "),
                     dict(self.body, password=42), dict(self.body, password=""),
                     dict(self.body, password=chr(0xD800))):
            self.problem(400, identity.login, body)

    def test_bearer_header_and_logout(self):
        self.create()
        identity = Identity(self.accounts)
        first, second = identity.login(self.body), identity.login(self.body)
        auth = header(first)
        for invalid in (None, 123, "", first["token"], "Basic " + first["token"],
                        auth + "\n", auth + ", " + auth, "Bearer " + secrets.token_urlsafe(32)):
            self.problem(401, identity.current, invalid)
            self.problem(401, identity.logout, invalid)
        identity.logout(auth)
        self.problem(401, identity.current, auth)
        self.problem(401, identity.logout, auth)
        self.assertEqual(identity.current(header(second))["role"], "operator")

    def test_absolute_expiry(self):
        self.create()
        identity = Identity(self.accounts)
        zone = timezone(timedelta(hours=8))
        with patch("identity.monotonic", return_value=0) as clock:
            earliest = datetime.now(zone).replace(microsecond=0) + timedelta(hours=1)
            result = identity.login(self.body)
            expiry = datetime.fromisoformat(result["expiresAt"])
            self.assertEqual(expiry.utcoffset(), timedelta(hours=8))
            self.assertTrue(earliest <= expiry <= datetime.now(zone) + timedelta(hours=1))
            clock.return_value = 3599
            identity.current(header(result))
            clock.return_value = 3600
            self.problem(401, identity.current, header(result))

    def test_published_expiry_is_enforced(self):
        self.create()
        identity = Identity(self.accounts)
        result = identity.login(self.body)
        with patch("identity.datetime") as clock:
            clock.now.return_value = datetime.fromisoformat(result["expiresAt"])
            self.problem(401, identity.current, header(result))

    def test_concurrent_accounts_and_single_logout(self):
        identity = Identity(self.accounts)
        accounts = [(credentials(), role, sorted(sites)) for role, sites in SCOPES.items()]
        for body, role, sites in accounts:
            create_account(self.accounts, **body, role=role, stations=sites)
        gate = Barrier(len(accounts), timeout=10)

        def login(account):
            body, role, sites = account
            gate.wait()
            auth = header(identity.login(body))
            view = identity.current(auth)
            self.assertTrue(view["username"] == body["username"])
            self.assertEqual((view["role"], view["stations"]), (role, sites))
            return auth

        def logout(auth):
            gate.wait()
            try:
                identity.logout(auth)
                return 200
            except Problem as exc:
                return exc.status

        with ThreadPoolExecutor(max_workers=len(accounts)) as pool:
            auths = list(pool.map(login, accounts))
            statuses = pool.map(logout, [auths[0]] * len(accounts))
            self.assertEqual(sorted(statuses), [200, 401, 401])
        self.problem(401, identity.current, auths[0])
        for auth in auths[1:]:
            identity.current(auth)

    def test_storage_isolation(self):
        for purpose in ("demo", "business"):
            with self.subTest(purpose=purpose):
                config = testkit.fresh(self)
                with session(config, purpose, prepare=True) as db:
                    db.execute("CREATE TABLE daily(kwh INTEGER)")
                    db.execute("INSERT INTO daily VALUES(42)")
                self.problem(400, Identity, config)
                self.problem(400, create_account, config, **self.body, role="operator", stations=["S1"])
                with session(config, purpose) as db:
                    self.assertEqual(db.tables(), {"pc_storage", "daily"})
                    self.assertEqual(db.execute("SELECT kwh FROM daily").fetchall(), [(42,)])

    def test_unavailable_database(self):
        self.create()
        identity = Identity(self.accounts)
        with closing(connect(self.accounts)) as raw, closing(raw.cursor()) as cursor:
            cursor.execute("DROP TABLE identity_versions")
        error = self.problem(503, identity.login, self.body)
        for value in (self.accounts.name, self.accounts.password, *self.body.values()):
            self.assertFalse(value in error)
        self.assertNotIn("identity_versions", tables(self.accounts))

    def test_failed_initial_version_rolls_back_all_account_rows(self):
        identity = Identity(self.accounts)
        with testkit.observe(self.accounts, "identity") as db:
            before = testkit.contents(db)
            testkit.reject_write(db, "reject_initial", "identity_versions")
            try:
                self.problem(503, self.create)
                self.assertTrue(testkit.contents(db) == before)
            finally:
                testkit.allow_write(db, "reject_initial")
        self.create()
        self.assertEqual(identity.login(self.body)["role"], "operator")

    def test_cli_requires_a_terminal(self):
        args = ["identity", "--role", "operator", "--stations", "S1"]
        business = testkit.fresh(self)
        with patch.dict(os.environ, testkit.environment(business, self.accounts), clear=True), \
                patch("sys.argv", args), patch("sys.stdin.isatty", return_value=False), \
                redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as stopped:
            main()
        self.assertEqual(stopped.exception.code, 1)
        self.assertFalse(tables(self.accounts))

    def test_cli_without_account_settings_leaves_business_empty(self):
        args = ["identity", "--role", "operator", "--stations", "S1"]
        business = testkit.fresh(self)
        with patch.dict(os.environ, testkit.environment(business), clear=True), \
                patch("sys.argv", args), patch("sys.stdin.isatty", return_value=True), \
                patch("builtins.input", return_value=self.body["username"]), \
                patch("getpass.getpass", return_value=self.body["password"]), \
                redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as stopped:
            main()
        self.assertEqual(stopped.exception.code, 1)
        self.assertFalse(tables(business))

    def test_cli_confirmation_and_interactive_input(self):
        args = ["identity", "--role", "reviewer", "--stations", "S1"]
        password = self.body["password"]
        output = io.StringIO()
        business = testkit.fresh(self)
        with patch.dict(os.environ, testkit.environment(business, self.accounts), clear=True), \
                patch("sys.argv", args), patch("sys.stdin.isatty", return_value=True), \
                patch("builtins.input", return_value=self.body["username"]), \
                redirect_stdout(output), redirect_stderr(output):
            with patch("getpass.getpass", side_effect=[password, secrets.token_urlsafe(32)]):
                with self.assertRaises(SystemExit):
                    main()
            self.assertFalse(tables(self.accounts))
            with patch("getpass.getpass", side_effect=[password, password]):
                main()
        self.assertFalse(tables(business))
        self.assertFalse(any(value in output.getvalue() for value in self.body.values()))
        self.assertEqual(Identity(self.accounts).login(self.body)["role"], "reviewer")
