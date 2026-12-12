"""用虚构档案和独立 HTTP 服务核对站内建档、试算、历史与登录范围。"""
import unittest
from urllib.parse import urlencode

if __package__:
    from . import test_activity_link
else:
    import test_activity_link


ORG = "organization"
USERS = ORG + "/users"
PREVIEW = USERS + "/preview"
HISTORY = ORG + "/history"


def profile(directory):
    # 与已有虚构档案同名。本站授权来自兼职部门，草案只选其中一个角色。
    return dict(version=directory["version"], name=directory["users"][0]["name"], enabled=True,
                primaryDepartmentId="S1-DATA", otherDepartmentIds=["S1-RUN"],
                roleIds=["S1-R-OPS", "S1-R-ASSET"])


class ProfileCreationTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def stations(self):
        return {role: self.api.request(role, "/stations") for role in ("operator", "reviewer", "manager")}

    def unchanged(self, directory, history):
        self.assertEqual(self.api.send(ORG, role="reviewer"), directory)
        self.assertEqual(self.api.send(HISTORY, role=self.api.reader), history)
        self.api.unchanged()

    def check_preview(self, body):
        preview = self.api.send(PREVIEW, body)
        uid = f"S1-PV{body['version'] + 1}"
        self.assertEqual((preview["stationId"], preview["version"], preview["userId"]),
                         ("S1", body["version"], uid))
        self.assertIs(preview["created"], True)
        self.assertIs(preview["applied"], False)
        self.assertIs(preview["pending"], False)
        self.assertEqual(preview["before"], dict(sourceIds=[], roleIds=[], permissions=[], reason="未建档"))
        return preview

    def check_creation(self, directory, body, preview, history):
        api = self.api
        version = directory["version"] + 1
        uid = preview["userId"]
        person = dict(id=uid, **{k: v for k, v in body.items() if k != "version"})
        saved = api.send(USERS, body)
        self.assertEqual((saved["stationId"], saved["createdUserId"], saved["version"]), ("S1", uid, version))
        self.assertIs(saved["applied"], False)
        self.assertCountEqual(saved["users"], directory["users"] + [person])
        for field in ("draft", "savedAt", "baseline", "loginActions", "loginGuide"):
            self.assertEqual(saved[field], directory[field], field)
        api.changed(ORG, ("新增人员档案", uid, version, "operator"))

        current = api.send(ORG, role=api.reader)
        self.assertNotIn("createdUserId", current)
        self.assertEqual(saved, dict(current, createdUserId=uid))
        self.assertEqual(api.send(USERS + "/" + uid, role="reviewer"), person)
        records = api.send(HISTORY, role=api.reader)
        self.assertEqual(len(records), len(history) + 1)
        self.assertEqual(records[1:], history)
        created = records[0]
        self.assertEqual((created["stationId"], created["kind"], created["subjectId"], created["version"]),
                         ("S1", "user", uid, version))
        self.assertIs(created["created"], True)
        self.assertIs(created["applied"], False)
        self.assertEqual(created["before"], dict(exists=False, id=uid, name="未建档", enabled=False,
                                                 primaryDepartmentId="", otherDepartmentIds=[], roleIds=[]))
        self.assertEqual(created["after"], person)
        self.assertEqual(created["impact"], preview)
        self.assertEqual(api.send(USERS + "/" + uid + "/history"), [created])

        # 响应未收到时先读历史，再重提原版。另一份同版表单也不能占用下一个编号。
        for proposal in (body, dict(body, name="虚构候选档案")):
            self.assertIn("刷新", api.send(USERS, proposal, 409)["error"])
        self.unchanged(current, records)
        return current, records

    def save_draft(self):
        api = self.api
        initial = api.send(ORG)
        original = initial["users"][0]
        stale = profile(initial)
        self.check_preview(stale)
        self.unchanged(initial, [])

        draft = dict(version=initial["version"], departmentIds=["S1-RUN"],
                     roleIds=["S1-R-ASSET"], userIds=[original["id"]])
        directory = api.send(ORG + "/draft", draft, method="PUT")
        api.changed(ORG, ("保存授权草案", "S1", initial["version"] + 1, "operator"))
        history = api.send(HISTORY)
        self.assertEqual([row["kind"] for row in history], ["draft"])
        self.assertCountEqual([p["userId"] for p in history[0]["forecast"]],
                              [p["id"] for p in initial["users"]])
        for path in (PREVIEW, USERS):
            self.assertIn("刷新", api.send(path, stale, 409)["error"])
        self.unchanged(directory, history)
        return directory, history, original

    def test_creation_keeps_frozen_draft_and_login_scope(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                self.check_draft_and_restart(demo)

    def check_draft_and_restart(self, demo):
        api = self.api
        with api.station(demo):
            sites = self.stations()
            actor = api.actors["operator"]
            directory, history, original = self.save_draft()
            body = profile(directory)
            preview = self.check_preview(body)
            uid = preview["userId"]
            role = next(r for r in directory["roles"] if r["id"] == "S1-R-ASSET")
            permissions = sorted(role["permissions"])
            self.assertEqual(preview["after"], dict(sourceIds=["S1-RUN"], roleIds=[role["id"]],
                                                    permissions=permissions, reason=""))
            self.assertEqual((preview["change"], preview["addedPermissions"], preview["removedPermissions"]),
                             ("added", permissions, []))
            self.assertEqual(api.send(PREVIEW, body), preview)
            self.unchanged(directory, history)

            current, records = self.check_creation(directory, body, preview, history)
            names = api.send(USERS + "?" + urlencode({"name": body["name"]}))
            self.assertCountEqual([p["id"] for p in names], [original["id"], uid])
            self.assertEqual(api.send(USERS + "/" + original["id"] + "/history"), [])
            live = next(p for p in current["preview"]["users"] if p["userId"] == uid)
            self.assertEqual(live["after"], preview["after"])
            for reader in ("reviewer", api.reader):
                api.send(USERS, profile(current), 403, role=reader)
            self.unchanged(current, records)
            self.assertEqual(self.stations(), sites)
            api.check_pages(1, resource=ORG)

        # 复用同一临时业务库，重启并重新登录，建档不能改动既有身份或站点范围。
        with api.service(demo=demo):
            self.assertEqual(self.stations(), sites)
            self.assertEqual(api.actors["operator"], actor)
            self.assertEqual(api.send(ORG), current)
            self.assertEqual(api.send(HISTORY, role="reviewer"), records)
            candidate = profile(current)
            api.send(PREVIEW, candidate)
            api.send(USERS, candidate, 403, role="reviewer")
            self.assertEqual(api.send(HISTORY), records)

    def test_disabled_profile_then_regular_edit(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                directory = api.send(ORG)
                body = dict(profile(directory), enabled=False, roleIds=[], otherDepartmentIds=[])
                preview = self.check_preview(body)
                self.assertEqual(preview["after"]["permissions"], [])
                self.assertEqual(preview["after"]["reason"], "档案已停用")
                self.unchanged(directory, [])
                current, records = self.check_creation(directory, body, preview, [])
                uid = preview["userId"]
                path = USERS + "/" + uid
                edit = dict(version=current["version"], name="虚构修订档案", enabled=True, roleIds=["S1-R-ASSET"])
                updated = api.send(path, edit, method="PUT")
                self.assertEqual(updated["version"], current["version"] + 1)
                api.changed(ORG, ("修订人员档案", uid, updated["version"], "operator"))
                revised, created = api.send(path + "/history")
                self.assertEqual(created, records[0])
                self.assertNotIn("created", revised)
                self.assertEqual(revised["before"], created["after"])
                self.assertEqual(revised["after"], api.send(path))
                self.unchanged(updated, [revised, created])

    def test_out_of_scope_and_unassignable_choices_leave_no_records(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                directory = api.send(ORG)
                other = api.request("manager", "/stations/S2/organization")
                body = profile(directory)
                disabled = next(r["id"] for r in directory["roles"] if not r["assignable"])
                for path in (PREVIEW, USERS):
                    for reader in ("reviewer", api.reader):
                        api.send(path, body, 403, role=reader)
                    api.request("operator", "/stations/S2/" + path, body, 403)
                    for foreign in (dict(primaryDepartmentId=other["ownerDepartmentId"]),
                                    dict(otherDepartmentIds=[other["ownerDepartmentId"]]),
                                    dict(roleIds=[other["roles"][0]["id"]])):
                        api.send(path, dict(body, **foreign), 404)
                    api.send(path, dict(body, roleIds=[disabled]), 400)
                    api.send(path, dict(body, id=directory["users"][0]["id"]), 400)
                self.unchanged(directory, [])
                self.assertEqual(api.request("manager", "/stations/S2/organization"), other)
                self.assertEqual(api.request("manager", "/stations/S2/organization/history"), [])


if __name__ == "__main__":
    unittest.main()
