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

    def test_register_and_production_actions_match_each_login_role_without_reusing_inspection(self):
        all_codes = [code for menu in self.call("menus") for code in menu["actions"]]
        self.assertEqual(len(all_codes), len(set(all_codes)))
        common = {"device.list", "device.read", "device.export", "production.read"}
        edit = {"device.update", "device.import"}
        run = {"production.assign", "production.request", "production.reschedule", "production.execute"}
        review = {"production.preapprove", "production.review"}
        matrix = self.initial["loginActions"]
        self.assertCountEqual(matrix["operator"], common | edit | run)
        self.assertCountEqual(matrix["reviewer"], common | review)
        self.assertCountEqual(matrix["manager"], common)
        self.assertEqual({code for code in all_codes if code.startswith(("production.", "device."))},
                         common | edit | run | review)
        roles = {r["code"]: set(r["permissions"]) for r in self.call("roles")}
        self.assertTrue(edit | {"device.export"} <= roles["ASSET"])
        self.assertFalse(edit & roles["VIEW"])
        self.assertTrue(common <= roles["VIEW"])
        self.assertEqual(roles["PROD"], run | {"station.read", "production.read"})
        self.assertEqual(roles["PROD_REVIEW"], review | {"station.read", "production.read"})
        self.assertFalse((run | review) & (roles["REVIEW"] | roles["LEAD"] | roles["OPS"]))
        self.assertTrue({"inspection.archive", "inspection.return"} <= roles["REVIEW"])

    def test_production_assignment_and_saved_forecast_survive_later_changes(self):
        path = "users/S1-U01"
        edit = dict(version=1, enabled=True, roleIds=["S1-R-ASSET", "S1-R-PROD"])
        trial = self.call(path + "/preview", "POST", edit)
        self.assertTrue(set(self.initial["loginActions"]["operator"]) <= set(trial["after"]["permissions"]))
        self.assertFalse(trial["applied"])
        self.assertEqual([], self.call("history"))
        self.call(path, "PUT", edit)
        draft = dict(self.plan, version=2, roleIds=["S1-R-PROD", "S1-R-PROD_REVIEW"])
        saved = self.call("draft", "PUT", draft)
        self.assertFalse(saved["applied"])
        row = saved["preview"]["users"][0]
        self.assertIn("device.import", row["removedPermissions"])
        self.assertIn("production.request", row["after"]["permissions"])
        self.assertNotIn("production.preapprove", row["after"]["permissions"])
        history = self.call("history")
        self.assertEqual(history[1]["impact"], trial)
        self.assertEqual(history[0]["forecast"][0]["permissions"], row["after"]["permissions"])
        self.assertEqual(history[0]["forecast"][0]["name"], self.initial["users"][0]["name"])
        self.assertEqual(history[0]["forecast"][6]["reason"], "档案已停用")
        new = dict(version=3, name="虚构审核岗", enabled=True, roleIds=["S1-R-PROD_REVIEW"])
        updated = self.call(path, "PUT", new)
        self.assertEqual(updated["loginActions"], self.initial["loginActions"])
        current = updated["preview"]["users"][0]["after"]["permissions"]
        self.assertCountEqual(current, ["station.read", "production.read", "production.preapprove", "production.review"])
        self.reject(409, "draft", "PUT", draft)
        self.reject(404, "draft", "PUT", dict(draft, version=4, roleIds=["S2-R-PROD"]))
        organization.initialize(self.db)
        self.assertEqual(history, self.call("history", role="reviewer")[1:])
        self.assertEqual([], self.call("history", role="manager", sid="S2"))

    def test_plan_guide_does_not_expand_roles_or_rewrite_saved_actions(self):
        guide = self.initial["loginGuide"]
        self.assertEqual(guide["version"], 2)
        self.assertEqual(guide["dispatchImportAction"], "production.assign")
        read = {"production.plan.read", "production.plan.export"}
        maintain = {"production.plan.create", "production.plan.update"}
        for role in ("operator", "reviewer", "manager"):
            self.assertEqual(guide, self.call(role=role)["loginGuide"])
            self.assertEqual(set(guide["productionPlans"][role]), read | maintain if role == "operator" else read)
            self.assertEqual(guide["dispatchImportAction"] in self.initial["loginActions"][role], role == "operator")
        self.assertFalse((read | maintain) & {code for r in self.initial["roles"] for code in r["permissions"]})
        self.reject(400, "draft", "PUT", dict(self.plan, loginGuide=guide))
        self.call("users/S1-U01", "PUT", dict(version=1, enabled=True, roleIds=["S1-R-PROD"]))
        saved = self.call("draft", "PUT", dict(self.plan, version=2))
        old = self.call("history")
        self.assertNotIn("loginGuide", self.call("preview", "POST", dict(self.plan, version=3)))
        self.assertEqual(old, self.call("history"))
        amended = self.call("roles/S1-R-PROD", "PUT",
                            dict(version=3, code="operator", name="虚构调度岗", assignable=False))
        self.assertEqual(amended["loginGuide"], guide)
        self.assertEqual(amended["preview"]["users"], saved["preview"]["users"])
        history = self.call("history")
        self.assertEqual(history[1:], old)
        self.assertEqual(history[0]["before"]["permissions"], history[0]["after"]["permissions"])
        self.assertNotIn("production.plan.", json.dumps(history))
        organization.initialize(self.db)
        self.assertEqual(self.call("history"), history)

    def test_legacy_draft_and_custom_codes_do_not_adopt_new_roles(self):
        draft = dict(departmentIds=["S1-PRD"], roleIds=["S1-R-OPS"], userIds=[])
        at = "2026-10-08T09:00:00+08:00"
        self.db.execute("UPDATE organization_state SET version=3, draft=?, saved_at=? WHERE station='S1'",
                        (json.dumps(draft), at))
        self.db.execute("INSERT INTO organization_role_settings VALUES('S1','S1-R-OPS','生产任务执行员','PROD',1)")
        detail = dict(before=None, after=draft, labels={"S1-R-OPS": "生产任务执行员"}, impact=None)
        self.db.execute("INSERT INTO organization_history VALUES('S1',3,'draft',NULL,?,?)", (at, json.dumps(detail)))
        old = self.call("history")
        organization.initialize(self.db)
        organization.initialize(self.db)
        data = self.call()
        self.assertEqual((data["draft"], data["savedAt"], data["version"]), (draft, at, 3))
        self.assertEqual(self.call("history"), old)
        self.assertNotIn("forecast", old[0])
        self.assertEqual(self.call("roles/S1-R-OPS")["code"], "PROD")
        self.assertNotIn("production.execute", data["preview"]["users"][0]["after"]["permissions"])
        self.assertEqual(self.call("roles/S1-R-PROD")["code"], "PROD-2")
        self.assertEqual(self.call("roles/S1-R-PROD")["name"], "生产任务执行员-2")
        self.assertEqual(self.call("roles/S2-R-PROD", sid="S2", role="manager")["code"], "PROD")
        edit = dict(version=3, enabled=True, roleIds=["S1-R-PROD"])
        trial = self.call("users/S1-U01/preview", "POST", edit)
        self.assertEqual(trial["after"]["reason"], "角色未列入本站")
        self.call("users/S1-U01", "PUT", edit)
        saved = self.call("draft", "PUT", dict(draft, version=4, roleIds=["S1-R-PROD"]))
        self.assertIn("production.execute", saved["preview"]["users"][0]["after"]["permissions"])
        self.assertEqual(old, self.call("history")[2:])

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

    def test_combined_filters_and_empty_result(self):
        query = dict(name=["禾"], enabled=["true"], departmentId=["S1-PRD"], roleId=["S1-R-DATA"])
        self.assertEqual([self.call("users/S1-U04")], self.call("users", query=query))
        self.assertEqual([], self.call("users", query=dict(query, enabled=["false"])))
        query = dict(name=["导出"], code=["dat"], assignable=["true"],
                     createdFrom=["2026-10-04"], createdTo=["2026-10-04"])
        self.assertEqual([self.call("roles/S1-R-DATA")], self.call("roles", query=query))
        self.reject(400, "roles", query=dict(query, createdTo=["2026-10-03"]))
        self.reject(400, "roles", query=dict(query, createdFrom=["2026-02-30"]))
        self.reject(400, "roles", query=dict(query, assignable=["1"]))
        self.reject(404, "users", query={"roleId": ["S2-R-OPS"]})
        query = dict(kind=["班组"], enabled=["false"], code=["prep"], name=["筹备"])
        self.assertEqual(["S1-PREP"], [x["id"] for x in self.call("departments", query=query)])

    def test_profile_trial_history_and_reopen(self):
        path = "users/S1-U01"
        original = self.call(path)
        body = dict(version=1, name=" 小朵 ", enabled=True, roleIds=["S1-R-OPS"],
                    primaryDepartmentId="S1-DATA", otherDepartmentIds=[])
        preview = self.call(path + "/preview", "POST", body)
        self.assertEqual("removed", preview["change"])
        self.assertEqual([], self.call("history"))
        self.assertEqual(self.initial, self.call())
        restored = self.call(path + "/preview", "POST", dict(body, otherDepartmentIds=["S1-RUN"]))
        self.assertEqual("unchanged", restored["change"])
        updated = self.call(path, "PUT", body)
        self.assertEqual("小朵", updated["users"][0]["name"])
        self.assertEqual(preview["after"], updated["preview"]["users"][0]["after"])
        self.reject(409, path + "/preview", "POST", body)
        self.reject(409, path, "PUT", body)
        # 旧客户端只传角色和状态，不丢掉新字段。
        self.call(path, "PUT", dict(version=2, enabled=False, roleIds=[]))
        self.assertEqual("S1-DATA", self.call(path)["primaryDepartmentId"])
        self.assertEqual("小朵", self.call(path)["name"])
        self.call("draft", "PUT", dict(self.plan, version=3, userIds=["S1-U01"]))
        organization.initialize(self.db)
        entries = self.call("history", role="reviewer")
        self.assertEqual([4, 3, 2], [x["version"] for x in entries])
        self.assertEqual("小朵", entries[0]["labels"]["S1-U01"])
        self.assertEqual(original, entries[-1]["before"])
        self.assertEqual(preview, entries[-1]["impact"])
        self.assertEqual(entries[1:], self.call(path + "/history"))
        self.assertEqual([], self.call("history", role="manager", sid="S2"))
        self.reject(404, "users/S2-U01/history")

    def test_role_fields_do_not_change_actions_or_existing_assignments(self):
        path = "roles/S1-R-OPS"
        before = self.call(path)
        edit = dict(version=1, code="daily", name="样例填报岗", assignable=False)
        updated = self.call(path, "PUT", edit)
        self.assertEqual(dict(before, code="DAILY", name="样例填报岗", assignable=False), self.call(path))
        self.assertEqual(self.initial["preview"]["users"], updated["preview"]["users"])
        self.assertEqual(self.initial["baseline"], updated["baseline"])
        self.reject(400, "users/S1-U03", "PUT", dict(version=2, enabled=True, roleIds=["S1-R-OPS"]))
        self.reject(409, path, "PUT", edit)
        self.reject(400, path, "PUT", dict(edit, version=2, code="data"))
        self.reject(400, path, "PUT", dict(edit, version=2, name="运行观察员"))
        self.reject(400, path, "PUT", dict(edit, version=2, permissions=[]))
        self.reject(400, path, "PUT", dict(edit, version=2, code=" BAD"))
        self.reject(404, "roles/S2-R-OPS", "PUT", dict(edit, version=2))
        organization.initialize(self.db)
        self.assertEqual(updated, self.call())
        self.assertEqual("OPS", self.call("roles/S2-R-OPS", sid="S2", role="manager")["code"])
        self.call(path, "PUT", dict(edit, version=2, assignable=True))
        self.assertEqual(2, len(self.call(path + "/history")))
        self.call("users/S1-U03", "PUT", dict(version=3, enabled=True, roleIds=["S1-R-OPS"]))

    def test_foreign_inactive_duplicate_departments_and_rejected_fields(self):
        body = dict(version=1, enabled=True, roleIds=[], name="小沐")
        for fields, status in ((dict(name="   "), 400), (dict(name="样" * 25), 400),
                               (dict(name="虚构\n名称"), 400), (dict(primaryDepartmentId="S2-RUN"), 404),
                               (dict(otherDepartmentIds=["S2-DATA"]), 404),
                               (dict(primaryDepartmentId="S1-PREP"), 400),
                               (dict(otherDepartmentIds=["S1-PREP"]), 400),
                               (dict(otherDepartmentIds=["S1-RUN"]), 400),
                               (dict(otherDepartmentIds=["S1-DATA"] * 2), 400),
                               (dict(permissions=[]), 400)):
            self.reject(status, "users/S1-U01", "PUT", dict(body, **fields))
            self.reject(status, "users/S1-U01/preview", "POST", dict(body, **fields))
        for role in ("reviewer", "manager"):
            self.reject(403, "users/S1-U01/preview", "POST", body, role=role)
            self.reject(403, "roles/S1-R-OPS", "PUT", dict(version=1, code="OPS", name="样例", assignable=False),
                        role=role)
        self.assertEqual(self.initial, self.call())
        self.assertEqual([], self.call("history"))

    def test_upgrade_original_database_without_rewriting_profiles_or_backdating_history(self):
        legacy = sqlite3.connect(":memory:")
        self.addCleanup(legacy.close)
        legacy.row_factory = sqlite3.Row
        legacy.execute("""CREATE TABLE organization_state(
            station TEXT PRIMARY KEY, version INTEGER NOT NULL,
            profiles TEXT NOT NULL, draft TEXT, saved_at TEXT)""")
        users = self.initial["users"]
        users[0].update(enabled=False, roleIds=[])
        draft = dict(self.initial["baseline"], departmentIds=["S1-HQ"])
        row = ("S1", 17, json.dumps(users), json.dumps(draft), "2026-10-08T09:00:00+08:00")
        legacy.execute("INSERT INTO organization_state VALUES(?,?,?,?,?)", row)
        organization.initialize(legacy)
        organization.initialize(legacy)
        self.assertEqual(row, tuple(legacy.execute("SELECT * FROM organization_state WHERE station='S1'").fetchone()))
        self.assertEqual([], organization.handle(legacy, "GET", "S1", ["history"], {}, "manager", {}))
        response = organization.handle(legacy, "PUT", "S1", ["users", "S1-U01"], {}, "operator",
                                       dict(version=17, enabled=True, roleIds=["S1-R-VIEW"]))
        self.assertEqual(draft, response["draft"])
        self.assertEqual(18, response["version"])
        self.assertEqual([18], [r[0] for r in legacy.execute("SELECT version FROM organization_history")])

    def test_historical_labels_survive_rename_and_duplicate_profile_names(self):
        self.call("draft", "PUT", dict(self.plan, userIds=["S1-U01", "S1-U02"]))
        self.call("users/S1-U01", "PUT", dict(version=2, name="小澈", enabled=True, roleIds=["S1-R-VIEW"]))
        original = self.call("history")
        self.call("roles/S1-R-OPS", "PUT", dict(version=3, code="DAILY", name="样例填报岗", assignable=False))
        self.call("draft", "PUT", dict(self.plan, version=4, userIds=["S1-U02"]))
        saved = self.call("history")
        self.assertEqual(original, saved[2:])
        self.assertEqual("日报填报员", saved[2]["labels"]["S1-R-OPS"])
        self.assertEqual("小满", saved[3]["labels"]["S1-U01"])
        self.assertEqual("小澈", saved[0]["labels"]["S1-U01"])
        self.assertEqual("小澈", saved[0]["labels"]["S1-U02"])
        self.assertNotEqual(saved[0]["before"]["userIds"], saved[0]["after"]["userIds"])


if __name__ == "__main__":
    unittest.main()
