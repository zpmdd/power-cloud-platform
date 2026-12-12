"""本站虚构档案的新建、试算与回执。只用临时业务库和程序生成的虚构身份。"""
import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from threading import Barrier

import test_accounts_http
from modules import organization

if __package__:
    from . import test_organization
else:
    import test_organization


FORM = dict(version=1, name="虚构示例甲", enabled=False, primaryDepartmentId="S1-RUN",
            otherDepartmentIds=[], roleIds=[])
PATHS = ("users/preview", "users")


class ProfileCreationTest(unittest.TestCase):
    setUp = test_organization.OrganizationTest.setUp
    call = test_organization.OrganizationTest.call
    reject = test_organization.OrganizationTest.reject

    def test_preview_and_save_enforce_the_same_fields_without_writing(self):
        before = self.db.total_changes
        self.db.execute("PRAGMA query_only=ON")
        for path in PATHS:
            for key in FORM:
                self.reject(400, path, "POST", {k: v for k, v in FORM.items() if k != key})
            for update in (dict(id="S1-PV2"), dict(stationId="S1"), dict(created=True), dict(version=True),
                           dict(enabled=1), dict(name="  "), dict(name="虚构\n名"), dict(name="甲" * 25),
                           dict(primaryDepartmentId=""), dict(primaryDepartmentId="S1-PREP"),
                           dict(otherDepartmentIds=["S1-PREP"]), dict(otherDepartmentIds=["S1-RUN"]),
                           dict(otherDepartmentIds=["S1-DATA"] * 2), dict(roleIds=["S1-R-VIEW"] * 2),
                           dict(roleIds=["S1-R-LEGACY"]), dict(roleIds=[None]), dict(otherDepartmentIds={})):
                with self.subTest(path=path, update=update):
                    self.reject(400, path, "POST", dict(FORM, **update))
            for update in (dict(primaryDepartmentId="S2-RUN"), dict(otherDepartmentIds=["S2-RUN"]),
                           dict(roleIds=["S2-R-VIEW"])):
                self.reject(404, path, "POST", dict(FORM, **update))
            self.reject(400, path, "POST", FORM, query={"name": ["虚构"]})
        self.assertEqual(self.initial, self.call())
        self.assertEqual([], self.call("history"))
        self.assertEqual(before, self.db.total_changes)

    def test_draft_and_same_name_creation_keep_distinct_frozen_history(self):
        draft = dict(version=1, departmentIds=["S1-DATA"], roleIds=["S1-R-VIEW"], userIds=["S1-U01"])
        directory = self.call("draft", "PUT", draft)
        previous, = self.call("history")
        self.assertIsNone(previous["before"])
        same = directory["users"][0]
        body = dict(version=2, name=" " + same["name"] + " ", enabled=True, primaryDepartmentId="S1-FIELD",
                    otherDepartmentIds=["S1-DATA", "S1-RUN"], roleIds=["S1-R-DATA", "S1-R-VIEW"])
        trial = self.call("users/preview", "POST", body)
        self.assertEqual((trial["stationId"], trial["version"], trial["userId"]), ("S1", 2, "S1-PV3"))
        self.assertIs(trial["created"], True)
        self.assertFalse(trial["applied"] or trial["pending"])
        self.assertEqual(trial["before"], dict(sourceIds=[], roleIds=[], permissions=[], reason="未建档"))
        self.assertEqual(trial["after"]["sourceIds"], ["S1-DATA"])
        self.assertEqual(trial["after"]["roleIds"], ["S1-R-VIEW"])
        self.assertEqual(trial["change"], "added")
        self.assertEqual(trial["addedPermissions"], trial["after"]["permissions"])
        self.assertEqual(self.call(), directory)
        self.assertEqual(self.call("history"), [previous])

        saved = self.call("users", "POST", body)
        uid = saved.pop("createdUserId")
        self.assertEqual(uid, trial["userId"])
        self.assertEqual(saved, self.call())
        self.assertEqual(saved["version"], 3)
        for key in ("savedAt", "baseline", "draft", "roles", "menus", "loginGuide", "loginActions"):
            self.assertEqual(directory[key], saved[key])
        self.assertEqual(saved["users"][:-1], directory["users"])
        self.assertEqual(saved["preview"]["users"][-1]["after"], trial["after"])
        new = self.call("users/" + uid)
        self.assertEqual(new, dict(id=uid, name=same["name"], enabled=True, primaryDepartmentId="S1-FIELD",
                                   otherDepartmentIds=["S1-RUN", "S1-DATA"], roleIds=["S1-R-VIEW", "S1-R-DATA"]))
        self.assertEqual(self.call("users", query={"name": [same["name"]]}), [same, new])
        created, old = self.call("history")
        self.assertEqual(previous, old)
        self.assertNotIn(uid, [u["userId"] for u in old["forecast"]])
        self.assertEqual((created["kind"], created["subjectId"], created["version"]), ("user", uid, 3))
        self.assertIs(created["created"], True)
        self.assertEqual(created["impact"], trial)
        self.assertEqual(created["after"], new)
        self.assertEqual(created["before"], dict(id=uid, exists=False, name="未建档", enabled=False,
                                                 primaryDepartmentId="", otherDepartmentIds=[], roleIds=[]))
        raw = self.db.execute("SELECT detail FROM organization_history WHERE station='S1' AND version=3").fetchone()
        self.assertEqual(json.loads(raw[0]), dict(before=None, after=new, created=True, impact=trial,
                                                  labels=created["labels"]))
        self.call("users/" + uid, "PUT", dict(version=3, enabled=False, roleIds=[]))
        organization.initialize(self.db)
        edited, original = self.call("users/" + uid + "/history")
        self.assertEqual(original, created)
        self.assertNotIn("created", edited)
        self.assertNotIn("created", edited["impact"])
        self.assertEqual(edited["before"], new)
        self.assertEqual(edited["after"], dict(new, enabled=False, roleIds=[]))
        self.assertEqual(self.call("history")[-1], previous)

    def test_role_changes_invalidate_trial_and_block_new_assignment(self):
        body = dict(FORM, enabled=True, roleIds=["S1-R-OPS"])
        self.assertEqual(self.call("users/preview", "POST", body)["change"], "added")
        role = self.call("roles/S1-R-OPS")
        saved = self.call("roles/S1-R-OPS", "PUT", dict(version=1, assignable=False,
                                                       name=role["name"], code=role["code"]))
        for path in PATHS:
            self.reject(409, path, "POST", body)
            self.reject(400, path, "POST", dict(body, version=2))
        self.assertEqual(self.call(), saved)
        history, = self.call("history")
        self.assertEqual(history["kind"], "role")
        self.assertNotIn("created", history)

    def test_id_collision_cannot_replace_an_existing_profile(self):
        users = self.initial["users"]
        users.append(dict(users[0], id="S1-PV2"))
        self.db.execute("UPDATE organization_state SET profiles=? WHERE station='S1'", (json.dumps(users),))
        for path in PATHS:
            self.reject(409, path, "POST", FORM)
        self.assertEqual(self.call("users"), users)
        self.assertEqual(self.call("history"), [])


class ProfileCreationHttpTest(unittest.TestCase):
    fixture = test_accounts_http.AccountServerTest
    setUp = fixture.setUp
    start = fixture.start
    login = fixture.login
    request = fixture.request

    def exercise(self, local):
        self.start(local)
        roles = ("operator", "reviewer", "manager")
        auth = {role: (dict(token=self.login(role, "S1")) if local else dict(headers={"X-Demo-Role": role}))
                for role in roles}
        auth["other"] = dict(token=self.login("manager", "S2")) if local else auth["manager"]

        def call(path="", body=None, role="operator", status=200, sid="S1"):
            result = self.request(f"stations/{sid}/organization" + path, method="POST" if body else "GET",
                                  body=body, status=status, **auth[role])
            if status >= 400:
                self.assertTrue(result["error"].strip())
            return result

        def visible_sites():
            return {role: self.request("stations", **auth[role]) for role in auth}

        sites = visible_sites()
        initial = call()
        other = call(role="other", sid="S2")
        with closing(sqlite3.connect(self.business if local else self.demo)) as db:
            before = db.execute("PRAGMA data_version").fetchone()
            for path in ("/users", "/users/preview"):
                for role in ("manager", "reviewer"):
                    call(path, FORM, role, 403)
                call(path, FORM, status=403, sid="S2")
                if local:
                    call(path, FORM, "other", 403)
                    self.request("stations/S1/organization" + path, method="POST", body=FORM, status=401)
            trial = call("/users/preview", FORM)
            self.assertEqual(trial["after"]["reason"], "档案已停用")
            self.assertEqual(trial["after"]["permissions"], [])
            self.assertEqual(trial["userId"], "S1-PV2")
            enabled = call("/users/preview", dict(FORM, enabled=True))
            self.assertEqual(enabled["after"]["reason"], "未分配角色")
            self.assertEqual(call(), initial)
            self.assertEqual(call("/history"), [])
            self.assertEqual(db.execute("PRAGMA data_version").fetchone(), before)

            saved = call("/users", FORM)
            uid = saved.pop("createdUserId")
            self.assertEqual(uid, trial["userId"])
            self.assertEqual(saved["version"], trial["version"] + 1)
            self.assertEqual(saved["preview"]["users"][-1]["after"], trial["after"])
            self.assertEqual(saved["loginActions"], initial["loginActions"])
            self.assertFalse(saved["applied"])
            self.assertTrue(saved["fictional"])
            for path in ("/users", "/users/preview"):
                call(path, FORM, status=409)
            for role in roles:
                self.assertEqual(call(role=role), saved)
                entry, = call("/users/" + uid + "/history", role=role)
                self.assertEqual(entry["impact"], trial)
                self.assertEqual(entry["after"], saved["users"][-1])
                self.assertFalse(entry["before"]["exists"])
            self.assertEqual(other, call(role="other", sid="S2"))
            call("/users/" + uid, role="other", sid="S2", status=404)
            self.assertEqual(visible_sites(), sites)
            events = db.execute("""SELECT stationId,action,subjectId,version,role FROM activity_records
                                   WHERE resource='organization'""").fetchall()
            self.assertEqual(events, [("S1", "新增人员档案", uid, 2, "operator")])

            # 仅向本例独立临时库注入末步失败，确认档案与历史也随外层事务回滚。
            db.execute("""CREATE TRIGGER block_activity BEFORE INSERT ON activity_records
                          BEGIN SELECT RAISE(ABORT,'虚构写入失败'); END""")
            call("/users", dict(FORM, version=2), status=503)
            self.assertEqual(call(), saved)
            self.assertEqual(call("/history"), [entry])
            self.assertEqual(db.execute("SELECT count(*) FROM activity_records").fetchone()[0], 1)

    def test_demo_roles(self):
        self.exercise(False)

    def test_independent_accounts(self):
        self.exercise(True)

    def test_concurrent_confirmation_at_one_version_creates_only_one_profile(self):
        self.start(local=False)
        barrier = Barrier(2)
        base = "stations/S1/organization"

        def confirm():
            with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
                barrier.wait(timeout=5)
                client.request("POST", "/api/" + base + "/users", json.dumps(FORM),
                               {"X-Demo-Role": "operator", "Content-Type": "application/json"})
                response = client.getresponse()
                return response.status, json.load(response)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = [pool.submit(confirm) for _ in range(2)]
            replies = [future.result() for future in results]
        self.assertCountEqual([status for status, _ in replies], [200, 409])
        self.assertEqual(next(data["createdUserId"] for status, data in replies if status == 200), "S1-PV2")
        entry, = self.request(base + "/history")
        self.assertEqual(entry["version"], 2)
        self.assertEqual(entry["subjectId"], "S1-PV2")
        records = self.request(base + "/users")
        self.assertEqual([t for t in records if t["name"] == FORM["name"]], [entry["after"]])
