"""电力云平台虚构组织样例的站内验收。"""
import json
import sqlite3
import unittest
from copy import deepcopy

from domain import Problem, SCOPES
from modules import organization


class OrganizationTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        organization.initialize(self.db)
        self.initial = self.call()
        self.plan = dict(self.initial["baseline"], version=1)

    def call(self, path="", method="GET", body=None, role="operator", sid="S1", query=None):
        value = organization.handle(self.db, method, sid, path.split("/") if path else [],
                                    query or {}, role, body or {})
        return json.loads(json.dumps(value))

    def reject(self, code, *args, **kwargs):
        with self.assertRaises(Problem) as ctx:
            self.call(*args, **kwargs)
        self.assertEqual(code, ctx.exception.status)

    def preview(self, **changes):
        response = self.call("preview", "POST", {**self.plan, **changes})
        self.assertFalse(response["applied"])
        return {r["userId"]: r for r in response["users"]}

    def test_initialization_keeps_outer_transaction_and_other_tables(self):
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(2, self.db.execute("SELECT count(*) FROM organization_state").fetchone()[0])
        self.db.execute("CREATE TABLE sentinel(value INTEGER)")
        self.db.execute("INSERT INTO sentinel VALUES(1)")
        organization.initialize(self.db)
        self.assertEqual(self.initial, self.call())
        self.assertEqual(1, self.db.execute("SELECT value FROM sentinel").fetchone()[0])
        self.db.rollback()
        self.assertEqual(0, self.db.execute("SELECT count(*) FROM organization_state").fetchone()[0])

    def test_departments_membership_and_menu_actions(self):
        self.assertTrue(self.initial["fictional"])
        self.assertEqual(self.initial["departments"], self.call("departments"))
        users = self.call("users", query={"departmentId": ["S1-PRD"]})
        self.assertEqual([1, 2, 3, 4, 6, 7, 8], [int(u["id"][-2:]) for u in users])
        self.assertEqual([], self.call("users", query={"departmentId": ["S1-PREP"]}))
        for role in self.call("roles"):
            menus = self.call("menus", query={"roleId": [role["id"]]})
            self.assertEqual(set(role["permissions"]), {k for m in menus for k in m["actions"]})
            self.assertTrue(all(not m["parentId"] or m["parentId"] in {n["id"] for n in menus}
                                for m in menus))
        self.assertNotIn("daily.export", self.call("roles/S1-R-OPS")["permissions"])
        self.assertIn("daily.export", self.call("roles/S1-R-DATA")["permissions"])

    def test_membership_union_and_inherited_grants_keep_each_source_once(self):
        users = self.preview(departmentIds=["S1-PRD", "S1-RUN", "S1-DATA"])
        self.assertEqual(["S1-DATA", "S1-PRD", "S1-RUN"], users["S1-U04"]["after"]["sourceIds"])
        self.assertEqual("unchanged", users["S1-U04"]["change"])
        self.assertEqual("added", users["S1-U05"]["change"])
        self.assertEqual(["S1-PRD"], users["S1-U03"]["after"]["sourceIds"])
        users = self.preview(departmentIds=["S1-DATA"])
        self.assertEqual("removed", users["S1-U01"]["change"])
        self.assertEqual(["S1-DATA"], users["S1-U04"]["after"]["sourceIds"])
        self.assertEqual(self.initial, self.call())

    def test_scope_evaluated_per_role_and_state(self):
        users = self.preview(departmentIds=["S1-HQ"])
        self.assertEqual(["S1-R-OPS"], users["S1-U01"]["after"]["roleIds"])
        self.assertEqual(["S1-R-LEAD"], users["S1-U02"]["after"]["roleIds"])
        self.assertEqual(["S1-R-VIEW", "S1-R-DATA"], users["S1-U04"]["after"]["roleIds"])
        self.assertEqual([], users["S1-U07"]["after"]["permissions"])  # 停用
        self.assertEqual([], users["S1-U08"]["after"]["permissions"])  # 本级不含管理部门
        self.assertEqual([], users["S1-U09"]["after"]["permissions"])  # 仅组织权限
        limited = self.preview(roleIds=["S1-R-VIEW"])["S1-U04"]
        self.assertEqual("changed", limited["change"])
        self.assertEqual(["daily.export", "monthly.export"], limited["removedPermissions"])
        self.assertIn("daily.read", limited["after"]["permissions"])
        self.assertEqual([], limited["addedPermissions"])

    def test_personal_proposals_never_expand_station_scope(self):
        users = self.preview(userIds=["S1-U05", "S1-U07"])
        for key in ("S1-U05", "S1-U07"):
            self.assertTrue(users[key]["pending"])
            self.assertEqual([], users[key]["after"]["permissions"])
        self.assertFalse(any(u["after"]["permissions"] for u in self.preview(roleIds=[]).values()))
        self.assertFalse(any(u["after"]["permissions"] for u in self.preview(departmentIds=[]).values()))

    def test_roles_disable_and_revoke_persist(self):
        path = "users/S1-U01"
        updated = self.call(path, "PUT", dict(version=1, enabled=False, roleIds=["S1-R-DATA"]))
        self.assertEqual(2, updated["version"])
        self.assertFalse(self.call(path)["enabled"])
        self.assertEqual([], updated["preview"]["users"][0]["after"]["permissions"])
        self.call(path, "PUT", dict(version=2, enabled=True, roleIds=["S1-R-DATA", "S1-R-OPS"]))
        organization.initialize(self.db)
        self.assertEqual(["S1-R-OPS", "S1-R-DATA"], self.call(path)["roleIds"])
        permissions = self.call("preview")["users"][0]["after"]["permissions"]
        self.assertIn("daily.export", permissions)
        self.assertIn("daily.edit", permissions)
        self.call(path, "PUT", dict(version=3, enabled=True, roleIds=[]))
        self.assertEqual([], self.call("preview")["users"][0]["after"]["permissions"])

    def test_unassignable_role_can_be_kept_or_removed_but_not_readded(self):
        path = "users/S1-U06"
        self.call(path, "PUT", dict(version=1, enabled=False, roleIds=["S1-R-LEGACY"]))
        self.call(path, "PUT", dict(version=2, enabled=True, roleIds=[]))
        self.reject(400, path, "PUT", dict(version=3, enabled=True, roleIds=["S1-R-LEGACY"]))
        self.assertEqual([], self.call(path)["roleIds"])

    def test_draft_keeps_baseline_and_simulated_scope_intact(self):
        original = deepcopy(SCOPES)
        other = self.call(sid="S2", role="manager")
        proposal = dict(self.plan, departmentIds=["S1-DATA"], userIds=["S1-U01"])
        expected = self.call("preview", "POST", proposal)
        saved = self.call("draft", "PUT", proposal)
        self.assertFalse(saved["applied"])
        self.assertEqual(self.initial["baseline"], saved["baseline"])
        self.assertEqual(dict(expected, version=2), saved["preview"])
        self.assertTrue(saved["savedAt"].endswith("+08:00"))
        organization.initialize(self.db)
        self.assertEqual(saved, self.call(role="manager"))
        self.assertEqual(saved["preview"], self.call("preview", role="reviewer"))
        self.assertEqual(other, self.call(sid="S2", role="manager"))
        self.assertEqual(original, SCOPES)

    def test_draft_recomputes_after_profile_change_without_rewriting_proposal(self):
        proposal = dict(self.plan, departmentIds=["S1-PRD", "S1-DATA"],
                        roleIds=[r for r in self.plan["roleIds"] if r != "S1-R-DATA"],
                        userIds=["S1-U07"])
        saved = self.call("draft", "PUT", proposal)
        self.assertEqual(dict(added=1, changed=1, removed=0, unchanged=7), saved["preview"]["counts"])
        changed = self.call("users/S1-U05", "PUT", dict(version=2, enabled=False, roleIds=["S1-R-VIEW"]))
        self.assertEqual(saved["draft"], changed["draft"])
        self.assertEqual(saved["savedAt"], changed["savedAt"])
        self.assertEqual(dict(added=0, changed=1, removed=0, unchanged=8), changed["preview"]["counts"])
        self.assertEqual(changed, self.call())

    def test_version_conflicts_cover_profiles_and_drafts(self):
        profile = dict(version=1, enabled=True, roleIds=["S1-R-LEAD"])
        updated = self.call("users/S1-U01", "PUT", profile)
        self.reject(409, "draft", "PUT", self.plan)
        self.reject(409, "preview", "POST", self.plan)
        self.assertEqual(updated, self.call())
        saved = self.call("draft", "PUT", dict(self.plan, version=2))
        self.reject(409, "users/S1-U01", "PUT", dict(profile, version=2))
        self.reject(400, "draft", "PUT", dict(self.plan, version=3))
        self.assertEqual(saved, self.call())

    def test_read_only_roles_cannot_edit(self):
        for role in ("reviewer", "manager"):
            self.assertEqual(self.initial, self.call(role=role))
            self.reject(403, "draft", "PUT", self.plan, role=role)
            self.reject(403, "preview", "POST", self.plan, role=role)
            self.reject(403, "users/S1-U01", "PUT", dict(version=1, enabled=False, roleIds=[]), role=role)
        self.reject(403, role="S1-R-OPS")
        self.assertEqual(self.initial, self.call())

    def test_scope_invalid_id_and_unknown_paths(self):
        self.reject(404, "users/S2-U01")
        self.reject(404, "menus", query={"roleId": ["S2-R-OPS"]})
        self.reject(404, "users", query={"departmentId": ["S2-RUN"]})
        self.reject(404, "users/S2-U01", "PUT", dict(version=1, enabled=True, roleIds=[]))
        self.reject(404, "users/S1-U01", "PUT", dict(version=1, enabled=True, roleIds=["S2-R-OPS"]))
        for field, key in (("roleIds", "S2-R-OPS"), ("departmentIds", "S2-PRD"), ("userIds", "S2-U01")):
            self.reject(404, "draft", "PUT", {**self.plan, field: [key]})
        self.reject(404, "publish", "POST", self.plan)
        self.reject(404, "unknown")
        self.assertEqual(self.initial, self.call())

    def test_strict_inputs_no_partial_write(self):
        for invalid in (dict(version=True), dict(applied=True), dict(roleIds="S1-R-VIEW"),
                        dict(userIds=[[]]), dict(userIds=["S1-U01", "S1-U01"]),
                        dict(departmentIds=["S1-PREP"]), dict(roleIds=["S1-R-SYS"])):
            self.reject(400, "draft", "PUT", {**self.plan, **invalid})
        self.reject(400, "draft", "PUT", {"version": 1})
        self.reject(400, "users/S1-U01", "PUT", dict(version=1, enabled=1, roleIds=[]))
        self.reject(400, "users", query={"departmentId": ["S1-HQ", "S1-RUN"]})
        self.reject(400, "roles", query={"id": ["unknown"]})
        self.assertEqual(self.initial, self.call())


if __name__ == "__main__":
    unittest.main()
