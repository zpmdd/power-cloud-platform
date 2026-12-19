"""独立账号演练和组织档案联验。仅新建临时虚构身份。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
import json
from secrets import token_hex
import sqlite3
from threading import Event, Thread
import unittest
from unittest.mock import patch

import access_trial
import test_accounts_http
from domain import Problem
from identity import AccountDirectory, create_account
from modules.organization import departments
from server import business_transaction, create_server


class AccessTrial(unittest.TestCase):
    request = test_accounts_http.AccountServerTest.request
    root = "trial-access"
    org = "stations/S1/organization"

    def setUp(self):
        test_accounts_http.AccountServerTest.setUp(self)
        self.admin, self.admin_body = self.create("operator", ["S1"])
        self.target, self.body = self.create("manager", ["S1", "S2"])
        self.other, self.other_body = self.create("operator", ["S1"])
        self.bind = self.root + "/bindings/" + self.target
        self.update = self.root + "/accounts/" + self.target

    def create(self, role, stations):
        values = dict(username=token_hex(12), password=token_hex(24))
        known = set()
        if self.accounts.exists():
            known = {a["actorId"] for a in AccountDirectory(self.accounts).list()}
        create_account(self.accounts, **values, role=role, stations=stations)
        [actor] = [a["actorId"] for a in AccountDirectory(self.accounts).list() if a["actorId"] not in known]
        return actor, values

    def start(self, admin=True):
        server = create_server(self.business, accounts_path=self.accounts, trial_admin=self.admin if admin else None)
        thread = Thread(target=server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.port = server.server_port
        self.editor = self.login(self.admin_body)["token"]
        self.control = self.login(self.other_body)["token"]
        return server

    def login(self, body, status=200):
        return self.request("login", method="POST", body=body, status=status)

    def put(self, url, body, status=200):
        return self.request(url, self.editor, method="PUT", body=body, status=status)

    def rule(self, version, *departments, profile="S1-U04"):
        return dict(version=version, accountVersion=1, organizationVersion=1,
                    profileId=profile, departmentIds=list(departments))

    def test_menu_change_follows_the_same_account_and_version(self):
        server = self.start()
        before = self.login(self.body)
        self.assertNotIn("hiddenPages", before)
        choices = self.request(self.root, self.editor)["menuPageIds"]
        self.assertEqual(len(set(choices)), 21)
        self.assertTrue({"daily", "production"} <= set(choices))
        self.assertFalse({"energy", "organization"} & set(choices))
        settings = dict(version=1, enabled=True, role="operator", stations=["S1"])
        for bad in (None, "daily", {}, [False], [[]], ["energy"], ["organization"], ["daily", "daily"]):
            self.put(self.update, dict(settings, hiddenPages=bad), 400)
        self.request("stations/S2/devices", before["token"])
        change = dict(settings, hiddenPages=["production", "daily"])
        updated = self.put(self.update, change)
        self.assertEqual(updated["version"], 2)
        self.assertEqual(updated["hiddenPages"], ["daily", "production"])
        self.put(self.update, change, 409)
        self.put(self.update, dict(change, version=2), 400)
        self.request("stations", before["token"], status=401)
        after = self.login(self.body)
        self.assertEqual((after["role"], after["stations"], after["actorId"]), ("operator", ["S1"], self.target))
        self.assertEqual(after["hiddenPages"], updated["hiddenPages"])
        # 导航显示独立于已授权资源的读取。
        self.request("stations/S1/production/tasks", after["token"])
        self.request("stations/S2/devices", after["token"], status=403)
        self.request("stations/S1/devices", self.control)
        self.assertNotIn("hiddenPages", self.login(self.other_body))
        server.shutdown()
        self.start()
        changed = self.put(self.update, dict(settings, version=2, role="manager", stations=["S2"]))
        self.assertEqual(changed["hiddenPages"], updated["hiddenPages"])
        login = self.login(self.body)
        self.assertEqual((login["stations"], login["hiddenPages"]), (["S2"], updated["hiddenPages"]))
        cleared = self.put(self.update, dict(settings, version=3, role="manager", stations=["S2"], hiddenPages=[]))
        self.assertNotIn("hiddenPages", cleared)
        self.request("stations", login["token"], status=401)
        self.assertNotIn("hiddenPages", self.login(self.body))
        history = self.request(self.root + "/history/" + self.target, self.editor)["accounts"]
        self.assertEqual([(h["version"], h.get("hiddenPages")) for h in history],
                         [(4, None), (3, updated["hiddenPages"]), (2, updated["hiddenPages"]), (1, None)])

    def test_waiting_write_uses_current_account_without_blocking_login_or_reads(self):
        http = self.start()
        caller = self.login(self.other_body)
        waiting = Event()
        gate = http.writer

        class Observed:
            def acquire(self, *, timeout):
                waiting.set()
                return gate.acquire(timeout=timeout)

            def release(self):
                gate.release()

        http.writer = Observed()
        with ThreadPoolExecutor(1) as pool:
            with gate:
                pending = pool.submit(self.request, "stations/S1/tasks", caller["token"], method="POST",
                                      body={"planId": "S1-P1"}, status=401)
                self.assertTrue(waiting.wait(3))
                self.assertEqual(self.login(self.body)["stations"], ["S1", "S2"])
                self.assertEqual(self.request("stations/S1/tasks", self.editor), [])
                AccountDirectory(self.accounts).update(self.other, 1, enabled=False)
                self.assertFalse(pending.done())
            pending.result(timeout=3)
        self.assertEqual(self.request("stations/S1/tasks", self.editor), [])

    def test_union_revocation_and_contrast_after_restart_without_management(self):
        server = self.start()
        initial = self.login(self.body)
        self.assertEqual(initial["stations"], ["S1", "S2"])
        overview = self.request(self.root, self.editor)
        self.assertTrue(overview["available"])
        self.assertEqual({a["actorId"] for a in overview["accounts"]}, {self.target, self.other})
        self.assertNotIn("username", str(overview))
        selected = self.put(self.bind, self.rule(0, "S1-RUN", "S1-DATA", "S1-PRD"))
        self.assertEqual(selected["sourceIds"], ["S1-DATA", "S1-PRD", "S1-RUN"])
        self.assertEqual(selected["effectiveStations"], ["S1", "S2"])
        self.request("stations", initial["token"], status=401)
        keep = self.put(self.bind, self.rule(1, "S1-DATA"))
        self.assertEqual(keep["sourceIds"], ["S1-DATA"])
        person = self.login(self.body)
        self.assertEqual(person["actorId"], self.target)
        export = "stations/S1/export?month=2026-11"
        self.assertIn("S1", self.request(export, person["token"]))
        self.put(self.bind, self.rule(1), 409)
        removed = self.put(self.bind, self.rule(2))
        self.assertEqual(removed["effectiveStations"], ["S2"])
        self.request(export, person["token"], status=401)
        narrowed = self.login(self.body)
        self.assertEqual(narrowed["stations"], ["S2"])
        self.assertEqual([s["id"] for s in self.request("stations", narrowed["token"])], ["S2"])
        self.request(export, narrowed["token"], status=403)
        self.request("stations/S1/devices", narrowed["token"], status=403)
        self.request("reports/comparison?station=S1&station=S2&year=2026&startMonth=11&endMonth=11",
                     narrowed["token"], status=403)
        self.request("stations/S2/devices", narrowed["token"])
        self.request(export, self.control)
        history = self.request(self.root + "/history/" + self.target, self.editor)
        self.assertEqual([b["version"] for b in history["bindings"]], [3, 2, 1])
        server.shutdown()
        self.start(admin=False)
        self.assertEqual(self.request(self.root, self.editor), {"available": False})
        self.put(self.bind, self.rule(3, "S1-RUN"), 403)
        self.assertEqual(self.login(self.body)["stations"], ["S2"])

    def department(self, key, **changes):
        current = self.request(self.org, self.editor)
        item = next(dept for dept in current["departments"] if dept["id"] == key)
        fields = {k: v for k, v in item.items() if k != "id"}
        self.put(self.org + "/departments/" + key, {**fields, **changes, "version": current["version"]})

    def test_history_progress_is_per_login_and_still_checks_current_scope(self):
        self.start()
        self.put(self.bind, self.rule(0, "S1-PRD"))
        first, second = [self.login(self.body)["token"] for _ in range(2)]
        self.department("S1-FIELD", parentId="S1-HQ")
        self.department("S1-FIELD", parentId="S1-PRD")
        with patch.object(departments, "prior_trees", wraps=departments.prior_trees) as history:
            self.request("stations", first)
            with patch.object(access_trial, "_scope", wraps=access_trial._scope) as scope:
                self.request("stations/S1/devices", first)
                self.request("stations/S2/devices", first)
                self.request("stations", self.control)
                self.assertEqual(scope.call_count, 2)
            self.request("stations", second)
            self.request("logout", second, method="POST", body={})
            self.request("stations", second, status=401)
            fresh = self.login(self.body)["token"]
            self.request("stations", fresh)
            self.department("S1-FIELD", name="虚构班组三")
            self.request("stations", first)
            self.request("stations", first)
            self.assertEqual([call.args[-1] for call in history.call_args_list], [1, 1, 3])
            self.department("S1-RUN", parentId="S1-HQ")
            self.department("S1-RUN", parentId="S1-PRD")
            self.request("stations", first, status=401)
            self.assertEqual(history.call_args.args[-1], 4)
            self.request("stations", first, status=401)

    def test_interrupted_review_does_not_mark_history_checked(self):
        self.start()
        self.put(self.bind, self.rule(0, "S1-PRD"))
        token = self.login(self.body)["token"]
        self.department("S1-RUN", parentId="S1-HQ")
        self.department("S1-RUN", parentId="S1-PRD")
        self.department("S1-FIELD", parentId="S1-HQ")
        original = departments.prior_trees

        def interrupted(*args):
            yield next(original(*args))
            raise sqlite3.OperationalError()

        with patch.object(departments, "prior_trees", interrupted):
            self.request("stations", token, status=503)
        self.request("stations", token, status=401)

    def test_parallel_older_read_cannot_overwrite_later_progress(self):
        self.start()
        self.put(self.bind, self.rule(0, "S1-PRD"))
        token = self.login(self.body)["token"]
        with closing(sqlite3.connect(self.business)) as db:
            self.assertEqual(db.execute("PRAGMA journal_mode=WAL").fetchone()[0], "wal")
        self.department("S1-FIELD", parentId="S1-HQ")
        original = departments.prior_trees
        paused, resume = Event(), Event()

        def hold_first(*args):
            yield from original(*args)
            if not paused.is_set():
                paused.set()
                self.assertTrue(resume.wait(4))

        with patch.object(departments, "prior_trees", hold_first), ThreadPoolExecutor(1) as pool:
            older = pool.submit(self.request, "stations", token)
            try:
                self.assertTrue(paused.wait(3))
                self.department("S1-FIELD", parentId="S1-PRD")
                latest = self.request("stations", token)
            finally:
                resume.set()
            self.assertEqual(older.result(timeout=3), latest)
        with patch.object(departments, "prior_trees", wraps=original) as history:
            self.request("stations", token)
            history.assert_not_called()
            self.department("S1-FIELD", parentId="S1-HQ")
            self.request("stations", token)
            self.assertEqual(history.call_args.args[-1], 3)
        AccountDirectory(self.accounts).update(self.target, 1, enabled=False)
        self.request("stations", token, status=401)

    def test_snapshot_older_than_completed_review_requires_login(self):
        server = self.start()
        self.put(self.bind, self.rule(0, "S1-PRD"))
        token = self.login(self.body)["token"]
        with closing(sqlite3.connect(self.business)) as db:
            self.assertEqual(db.execute("PRAGMA journal_mode=WAL").fetchone()[0], "wal")
        with business_transaction(server, write=False) as snapshot:
            self.assertEqual(access_trial.organization.read_for_access(snapshot)["version"], 1)
            self.department("S1-FIELD", parentId="S1-HQ")
            self.request("stations", token)
            with self.assertRaises(Problem) as caught:
                server.identity.current("Bearer " + token, restrict=lambda *args: access_trial.access(snapshot, *args))
            self.assertEqual(caught.exception.status, 401)
        self.request("stations", token, status=401)
        self.assertEqual(self.login(self.body)["stations"], ["S1", "S2"])

    def test_idle_sessions_lose_access_after_department_returns(self):
        self.start()
        self.put(self.bind, self.rule(0, "S1-PRD"))
        screen = {"Origin": "http://127.0.0.1:3102"}
        idle = [(self.request("login", method="POST", headers=headers, body=self.body)["token"], headers)
                for headers in ({}, screen)]
        active = self.login(self.body)["token"]
        self.department("S1-RUN", parentId="S1-HQ")
        self.request("stations", active, status=401)
        restricted = self.login(self.body)
        self.assertEqual(restricted["stations"], ["S2"])
        self.department("S1-RUN", parentId="S1-PRD")
        for token, headers in idle:
            self.request("stations", token, headers=headers, status=401)
            self.request("stations/S1/devices", token, headers=headers, status=401)
        for token in (active, restricted["token"]):
            self.request("stations", token, status=401)
        self.assertEqual(self.login(self.body)["stations"], ["S1", "S2"])
        self.request("stations", self.control)

    def test_only_a_real_source_change_requires_reauthentication(self):
        self.start()
        self.put(self.bind, self.rule(0, "S1-PRD", "S1-DATA"))
        token = self.login(self.body)["token"]
        self.department("S1-RUN", name="虚构运行组三")
        self.department("S1-FIELD", parentId="S1-HQ")
        self.department("S1-PRD", parentId="S1-DATA")
        self.request("stations/S1/devices", token)
        # 上级来源之一短暂消失，另一来源始终在场。即使两站都可见，也须重核授权。
        self.department("S1-RUN", parentId="S1-HQ")
        self.assertEqual(self.login(self.body)["stations"], ["S1", "S2"])
        self.department("S1-RUN", parentId="S1-PRD")
        self.request("stations", token, status=401)

    def test_idle_grant_then_revocation_while_station_was_hidden(self):
        self.start()
        self.put(self.bind, self.rule(0, "S1-FIELD"))
        restricted = self.login(self.body)
        self.assertEqual(restricted["stations"], ["S2"])
        self.department("S1-RUN", parentId="S1-FIELD")
        self.assertEqual(self.login(self.body)["stations"], ["S1", "S2"])
        self.department("S1-RUN", parentId="S1-PRD")
        self.request("stations", restricted["token"], status=401)
        self.assertEqual(self.login(self.body)["stations"], ["S2"])

    def test_new_unrelated_department_and_changed_grandparent(self):
        self.start()
        self.put(self.bind, self.rule(0, "S1-DATA"))
        token = self.login(self.body)["token"]
        # 另建虚构组、调整上级。本人主部门直接命中的来源始终未变。
        self.request(self.org + "/departments", self.editor, method="POST",
                     body=dict(version=1, name="虚构新组", code="DEMO_NEW", enabled=True,
                               kind="班组", parentId="S1-HQ"))
        self.department("S1-PRD", parentId="S1-DATA")
        self.department("S1-PRD", parentId="S1-HQ")
        self.request("stations/S1/devices", token)
        # 另一档案在运行组，部门调整一度新增祖先授权，调回后也需重登。
        self.put(self.bind, dict(self.rule(1, "S1-DATA", profile="S1-U01"), organizationVersion=4))
        other = self.login(self.body)
        self.assertEqual(other["stations"], ["S2"])
        self.department("S1-PRD", parentId="S1-DATA")
        self.assertEqual(self.login(self.body)["stations"], ["S1", "S2"])
        self.department("S1-PRD", parentId="S1-HQ")
        self.request("stations", other["token"], status=401)

    def test_bound_profile_disabled_and_reenabled(self):
        self.start()
        self.put(self.bind, self.rule(0, "S1-RUN"))
        before = self.login(self.body)
        user = self.org + "/users/S1-U04"
        roles = self.request(user, self.editor)["roleIds"]
        self.put(user, dict(enabled=False, roleIds=roles, version=1))
        self.request("stations", before["token"], status=401)
        self.login(self.body, 401)
        self.request("stations/S1/devices", self.control)
        self.put(user, dict(enabled=True, roleIds=roles, version=2))
        self.request("stations", before["token"], status=401)
        self.assertEqual(self.login(self.body)["stations"], ["S1", "S2"])
        self.put(self.bind, self.rule(1, profile=None), 409)
        unbound = self.put(self.bind, dict(self.rule(1, profile=None), organizationVersion=3))
        self.assertIsNone(unbound["profileEnabled"])
        self.assertEqual(unbound["binding"], dict(version=2, profileId=None, departmentIds=[]))

    def test_change_role_and_account_status_same_actor(self):
        self.start()
        before = self.login(self.body)
        change = dict(enabled=True, role="operator", stations=["S1"], version=1)
        self.put(self.update, dict(change, stations=["S2"]), 400)
        self.put(self.update, change)
        self.put(self.update, dict(change, enabled=False), 409)
        self.request("stations", before["token"], status=401)
        after = self.login(self.body)
        self.assertEqual((after["actorId"], after["stations"], after["role"]), (self.target, ["S1"], "operator"))
        self.request("stations/S1/production/tasks", after["token"], method="POST", body={"planId": "S1-PP1"})
        self.request("stations/S2/devices", after["token"], status=403)
        self.put(self.update, dict(change, version=2, enabled=False))
        self.request("stations", after["token"], status=401)
        self.login(self.body, 401)
        self.put(self.update, dict(change, version=3))
        self.request("stations", after["token"], status=401)
        self.assertEqual(self.login(self.body)["actorId"], self.target)
        self.request("stations", self.control)
        rows = self.request(self.root + "/history/" + self.target, self.editor)["accounts"]
        self.assertEqual([a["version"] for a in rows], [4, 3, 2, 1])
        self.assertEqual([a["enabled"] for a in rows], [True, False, True, True])

    def test_explicit_administrator_self_exclusion_and_competing_bindings(self):
        with self.assertRaises(Problem):
            create_server(self.demo, trial_admin=self.admin)
        with self.assertRaises(Problem):
            create_server(self.business, accounts_path=self.accounts, trial_admin=self.target)
        self.start()
        self.assertEqual(self.request(self.root, self.control), {"available": False})
        self.request(self.bind, self.control, method="PUT", body=self.rule(0), status=403)
        self.request(self.root + "/history/" + self.target, self.control, status=403)
        self.put(self.root + "/bindings/" + self.admin, self.rule(0), 403)
        for rule in (self.rule(0, "S2-DATA"), self.rule(0, "S1-PREP"), self.rule(0, "S1-DATA", "S1-DATA"),
                     self.rule(0, "S1-DATA", profile=None), self.rule(0, profile="S2-U04")):
            self.put(self.bind, rule, 400)

        def apply(uid):
            with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as connection:
                connection.request("PUT", "/api/trial-access/bindings/" + uid,
                                   json.dumps(self.rule(0, "S1-RUN")).encode(),
                                   {"Authorization": "Bearer " + self.editor, "Content-Type": "application/json"})
                response = connection.getresponse()
                result = json.loads(response.read())
                if response.status == 200:
                    self.assertEqual(result["binding"]["version"], 1)
                return response.status

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(apply, [self.target, self.other])), [200, 409])
