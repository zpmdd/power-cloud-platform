"""只用独立虚构样例核对部门原始目录、保存前影响、历史和整站版本。"""
import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from copy import deepcopy

from domain import Problem
from modules import organization
from modules.organization import departments

if __package__:
    from . import test_http, test_organization
else:
    import test_http
    import test_organization


NEW = dict(version=1, name=" 虚构机动组 ", code="team_2-a", kind="班组", enabled=True, parentId="S1-PRD")
ALL = {"includeDepartments": ["true"]}


def edit(data, key, **changes):
    node = next(d for d in data["departments"] if d["id"] == key)
    fields = {k: v for k, v in node.items() if k != "id"}
    return dict(fields, version=data["version"], **changes)


class DepartmentTest(unittest.TestCase):
    setUp = test_organization.OrganizationTest.setUp
    call = test_organization.OrganizationTest.call
    reject = test_organization.OrganizationTest.reject

    def both_rejected(self, status, body, key=None, **options):
        path = "departments" + ("/" + key if key else "")
        before = self.db.total_changes
        self.reject(status, path + "/preview", "POST", body, **options)
        self.reject(status, path, "PUT" if key else "POST", body, **options)
        self.assertEqual(self.db.total_changes, before)

    def test_creation_receipt_and_history_are_separate_from_legacy(self):
        self.assertTrue(self.initial["departmentEditing"])
        self.assertEqual(len(self.initial["departments"]), 6)
        changes = self.db.total_changes
        trial = self.call("departments/preview", "POST", NEW)
        node = dict(id="S1-DV2", name="虚构机动组", code="TEAM_2-A", kind="班组", enabled=True, parentId="S1-PRD")
        self.assertEqual(trial, dict(stationId="S1", version=1, departmentId=node["id"], created=True,
                                     applied=False, before=None, after=node, users=[]))
        self.assertEqual(self.call(), self.initial)
        self.assertEqual(self.call("history", query=ALL), [])
        self.assertEqual(self.db.execute("SELECT * FROM organization_departments").fetchall(), [])
        self.assertEqual(changes, self.db.total_changes)
        saved = self.call("departments", "POST", NEW)
        key = saved.pop("createdDepartmentId")
        self.assertEqual((key, saved["version"]), (node["id"], 2))
        self.assertEqual(saved["departments"][4], node)
        self.assertEqual(saved, self.call(role="reviewer"))
        self.assertEqual(self.call("departments", query=dict(code=["team"], kind=["班组"])), [node])
        self.assertEqual(self.call("departments", query=dict(name=["未登记"])), [])
        self.both_rejected(409, NEW)
        self.reject(400, "departments/" + key, "PUT", dict(NEW, version=2))
        change = edit(saved, key, name="虚构新组", parentId="S1-HQ", code="new", enabled=False)
        updated = self.call("departments/" + key, "PUT", change)
        self.assertEqual(updated["departments"][-1], dict(node, name="虚构新组", parentId="S1-HQ",
                                                          code="NEW", enabled=False))
        self.assertEqual(updated, self.call())
        self.assertEqual(self.call("history"), [])
        self.assertEqual(self.call("history", query={"includeDepartments": ["false"]}), [])
        records = self.call("departments/" + key + "/history", role="manager")
        self.assertEqual(records, self.call("history", query=ALL))
        revised, created = records
        self.assertEqual((created["kind"], created["created"], created["subjectId"]), ("department", True, key))
        self.assertEqual((created["before"], created["after"], created["impact"]), (None, node, trial))
        self.assertFalse(revised["created"])
        self.assertEqual(revised["before"], node)
        self.assertEqual((revised["version"], revised["impact"]["version"]), (3, 2))
        self.assertEqual(self.call("departments/S1-HQ/history"), [])
        for query in ({"includeDepartments": ["1"]}, {"includeDepartments": ["true", "false"]}, {"other": ["x"]}):
            self.reject(400, "history", query=query)
        self.reject(400, "departments/" + key + "/history", query=ALL)
        self.reject(404, "departments/S2-PRD/history")
        self.reject(404, "departments/" + key + "/history", role="manager", sid="S2")

    def test_strict_fields_cycles_references_and_read_only_roles(self):
        for invalid in ({k: v for k, v in NEW.items() if k != missing} for missing in NEW):
            self.both_rejected(400, invalid)
        for patch in (dict(version=True), dict(enabled=1), dict(parentId=None), dict(parentId=" "),
                      dict(parentId="S1-PREP"), dict(name="  "), dict(name="\n虚构"), dict(name="虚" * 25),
                      dict(code="1x"), dict(code="a" * 33), dict(code="A B"), dict(code="prep"),
                      dict(code="run"), dict(code=None), dict(kind="中心"), dict(kind=[]),
                      dict(id="S1-DV2"), dict(name=" 巡检二组 "), dict(stationId="S2")):
            with self.subTest(fields=tuple(patch)):
                self.both_rejected(400, dict(NEW, **patch))
        for parent in ("S2-RUN", "S1-MISSING"):
            self.both_rejected(404, dict(NEW, parentId=parent))
        self.both_rejected(404, NEW, "S2-RUN")
        self.both_rejected(400, NEW, "S1-HQ")
        for parent in ("S1-PRD", "S1-FIELD", "S1-RUN"):
            self.both_rejected(400, edit(self.initial, "S1-PRD", parentId=parent), "S1-PRD")
        for role in ("manager", "reviewer"):
            self.both_rejected(403, NEW, role=role)
            self.both_rejected(403, NEW, "S1-PRD", role=role)
        self.both_rejected(403, NEW, sid="S2")
        self.reject(404, "departments/S1-PRD", "DELETE")
        self.assertEqual(self.initial, self.call())

    def test_new_codes_global_legacy_codes_stay_with_original_node(self):
        # 另一站尚未编辑时仍占用所有原编码，包括已停用节点。
        renamed = self.call("departments/S1-RUN", "PUT", edit(self.initial, "S1-RUN", name="虚构改名", code="run"))
        recoded = self.call("departments/S1-RUN", "PUT", edit(renamed, "S1-RUN", code="x" * 32))
        self.both_rejected(400, dict(NEW, version=3, code="run"))
        self.both_rejected(400, edit(recoded, "S1-RUN", code="run"), "S1-RUN")
        # 试算后另一站占用该编码。用隔离库构造站内只读的第二站目录。
        form = dict(NEW, version=3)
        self.call("departments/preview", "POST", form)
        other = self.call(sid="S2", role="manager")
        other["departments"][-1]["code"] = "TEAM_2-A"
        self.db.execute("INSERT INTO organization_departments VALUES(?,?,?)",
                        ("S2", other["version"], json.dumps(other["departments"])))
        with self.assertRaises(Problem) as caught:
            self.call("departments", "POST", form)
        self.assertEqual((caught.exception.status, str(caught.exception)), (400, "类别编码已占用"))
        self.both_rejected(400, edit(recoded, "S1-RUN", code=NEW["code"]), "S1-RUN")
        self.assertEqual(self.call(), recoded)
        self.assertEqual(self.call(sid="S2", role="manager"), other)
        # 不同父允许同名，移动进同名兄弟处时拒绝，已停用的兄弟也参与检查。
        saved = self.call("departments", "POST", dict(form, code="OTHER", name="筹备组"))
        self.both_rejected(400, edit(saved, "S1-DV4", parentId="S1-DATA"), "S1-DV4")
        self.both_rejected(400, edit(saved, "S1-DV4", name=" 虚构改名 "), "S1-DV4")

    def test_fixed_plan_compares_whole_tree_and_preserves_source_only_changes(self):
        plan = dict(self.plan, departmentIds=["S1-PRD", "S1-DATA"], userIds=["S1-U07"])
        old = self.call("draft", "PUT", plan)
        prior = self.call("history")
        raw = "SELECT profiles,draft,saved_at FROM organization_state WHERE station='S1'"
        before = tuple(self.db.execute(raw).fetchone())
        body = edit(old, "S1-PRD", parentId="S1-DATA")
        trial = self.call("departments/S1-PRD/preview", "POST", body)
        self.assertEqual(self.call(), old)
        self.assertEqual(trial["version"], 2)
        self.assertEqual([x["userId"] for x in trial["users"]],
                         ["S1-U01", "S1-U02", "S1-U03", "S1-U06", "S1-U07", "S1-U08"])
        for row in trial["users"]:
            self.assertEqual(row["change"], "unchanged")
            self.assertEqual(row["pending"], row["userId"] == "S1-U07")
            self.assertEqual(row["before"]["sourceIds"], ["S1-PRD"])
            self.assertEqual(row["after"], dict(row["before"], sourceIds=["S1-DATA", "S1-PRD"]))
        saved = self.call("departments/S1-PRD", "PUT", body)
        self.assertEqual(tuple(self.db.execute(raw).fetchone()), before)
        self.assertEqual([d["code"] for d in saved["departments"]], ["HQ", "DATA", "PREP", "PRD", "RUN", "FIELD"])
        self.assertEqual(saved["departments"][-2:], old["departments"][2:4])
        for field in ("users", "roles", "draft", "savedAt", "menus", "loginActions", "baseline"):
            self.assertEqual(saved[field], old[field])
        self.assertEqual([u["id"] for u in self.call("users", query={"departmentId": ["S1-DATA"]})],
                         [f"S1-U{i:02}" for i in range(1, 9)])
        for row in trial["users"]:
            for version, key in ((old, "before"), (saved, "after")):
                item = next(r for r in version["preview"]["users"] if r["userId"] == row["userId"])
                self.assertEqual(row[key], item["after"])
        entry, = self.call("departments/S1-PRD/history")
        self.assertEqual(entry["impact"], trial)
        self.assertEqual(self.call("history"), prior)
        for key, name in (("S1-HQ", "运营中心"), ("S1-DATA", "数据管理部"), ("S1-PRD", "生产项目部"),
                          ("S1-RUN", "运行一组"), ("S1-FIELD", "巡检二组"), ("S1-U07", "小宁")):
            self.assertEqual(entry["labels"][key], name)
        self.both_rejected(400, edit(saved, "S1-DATA", parentId="S1-RUN"), "S1-DATA")
        self.call("departments/S1-DATA", "PUT", edit(saved, "S1-DATA", name="虚构新上级"))
        self.call("users/S1-U07", "PUT", dict(version=4, name="虚构同名", enabled=True, roleIds=[]))
        self.assertEqual(self.call("departments/S1-PRD/history"), [entry])
        self.assertEqual(self.call("history", query=ALL)[2:], [entry, *prior])

    def test_changing_owner_ancestry_rechecks_roles_outside_moved_subtree(self):
        saved = self.call("draft", "PUT", dict(self.plan, departmentIds=["S1-HQ"], userIds=["S1-U02"]))
        body = edit(saved, "S1-RUN", parentId="S1-DATA")
        trial = self.call("departments/S1-RUN/preview", "POST", body)
        lead, = trial["users"]
        self.assertEqual((lead["userId"], lead["change"], lead["pending"]), ("S1-U02", "removed", True))
        self.assertEqual(lead["before"]["sourceIds"], lead["after"]["sourceIds"])
        self.assertEqual(lead["before"]["roleIds"], ["S1-R-LEAD"])
        self.assertEqual(lead["after"]["roleIds"], [])
        self.assertEqual(lead["removedPermissions"], lead["before"]["permissions"])
        self.assertEqual(lead["after"]["reason"], "角色无本站权限或范围不符")
        self.call("departments/S1-RUN", "PUT", body)
        entry, = self.call("departments/S1-RUN/history")
        self.assertEqual(entry["labels"]["S1-HQ"], "运营中心")
        self.assertEqual(entry["labels"]["S1-U02"], "小澈")

    def test_baseline_and_frozen_user_labels_without_historical_backfill(self):
        body = edit(self.initial, "S1-FIELD", parentId="S1-DATA")
        trial = self.call("departments/S1-FIELD/preview", "POST", body)
        removed, changed = trial["users"]
        self.assertEqual((removed["userId"], removed["change"]), ("S1-U03", "removed"))
        self.assertEqual((changed["userId"], changed["change"]), ("S1-U08", "unchanged"))
        self.assertNotEqual(changed["before"]["reason"], changed["after"]["reason"])
        self.assertEqual(changed["after"]["sourceIds"], [])
        person = self.initial["users"][3]
        old = dict(before=person, after=person, labels={}, impact=None)
        raw = json.dumps(old)
        self.db.execute("INSERT INTO organization_history VALUES('S1',1,'user','S1-U04','旧样例',?)", (raw,))
        change = dict(version=1, enabled=True, roleIds=person["roleIds"],
                      primaryDepartmentId="S1-FIELD", otherDepartmentIds=["S1-HQ"])
        saved = self.call("users/S1-U04", "PUT", change)
        current, legacy = self.call("users/S1-U04/history")
        self.assertEqual(legacy["labels"], {})
        for key in ("S1-RUN", "S1-DATA", "S1-HQ", "S1-FIELD", "S1-PRD"):
            self.assertIn(key, current["labels"])
        self.call("departments/S1-FIELD", "PUT", edit(saved, "S1-FIELD", name="虚构新名称"))
        organization.initialize(self.db)
        self.assertEqual(self.call("users/S1-U04/history"), [current, legacy])
        self.assertEqual(self.db.execute("SELECT detail FROM organization_history WHERE version=1").fetchone()[0], raw)

    def test_disable_blocks_children_and_all_references_even_inactive_people(self):
        self.both_rejected(400, edit(self.initial, "S1-DATA", enabled=False), "S1-DATA")
        path = "departments/S1-PREP"
        active = self.call(path, "PUT", edit(self.initial, "S1-PREP", enabled=True))
        self.assertTrue(active["departments"][-1]["enabled"])
        for change in (dict(primaryDepartmentId="S1-PREP"),
                       dict(primaryDepartmentId="S1-DATA", otherDepartmentIds=["S1-PREP"])):
            active = self.call("users/S1-U07", "PUT", dict(version=active["version"], enabled=False, roleIds=[], **change))
            self.both_rejected(400, edit(active, "S1-PREP", enabled=False), "S1-PREP")
        active = self.call("users/S1-U07", "PUT", dict(version=4, enabled=False, roleIds=[], otherDepartmentIds=[]))
        disable = edit(active, "S1-PREP", enabled=False)
        for source in ("owner", "role", "baseline"):
            # 独立改变一种引用，避免原目录的重叠关联遮住单项检查。
            data = deepcopy(active)
            if source == "owner":
                data["ownerDepartmentId"] = "S1-PREP"
            elif source == "role":
                data["roles"][0]["departmentIds"] = ["S1-PREP"]
            else:
                data["baseline"]["departmentIds"] = ["S1-PREP"]
            with self.subTest(source=source), self.assertRaises(Problem) as error:
                departments.propose(self.db, data, data["departments"][-1], disable)
            self.assertEqual(error.exception.status, 400)
        active = self.call("draft", "PUT", dict(self.plan, version=5, departmentIds=["S1-PREP"]))
        self.both_rejected(400, edit(active, "S1-PREP", enabled=False), "S1-PREP")
        active = self.call("draft", "PUT", dict(self.plan, version=6))
        off = self.call(path, "PUT", edit(active, "S1-PREP", enabled=False))
        self.assertFalse(off["departments"][-1]["enabled"])
        self.both_rejected(400, dict(NEW, version=8, parentId="S1-PREP"))

    def test_disabled_legacy_parent_keeps_active_children_and_structural_membership(self):
        tree = self.initial["departments"]
        tree[1]["enabled"] = False
        self.db.execute("INSERT INTO organization_departments VALUES('S1',1,?)", (json.dumps(tree),))
        users = self.call("users", query={"departmentId": ["S1-PRD"]})
        self.assertEqual(len(users), 7)
        self.assertEqual(self.call()["preview"]["departmentSources"]["S1-RUN"], [])
        plan = dict(self.plan, departmentIds=["S1-HQ", "S1-RUN"])
        saved = self.call("draft", "PUT", plan)
        self.assertEqual(saved["preview"]["departmentSources"]["S1-RUN"], ["S1-HQ", "S1-RUN"])
        self.assertEqual(saved["preview"]["departmentSources"]["S1-PRD"], [])
        self.assertIn("daily.edit", saved["preview"]["users"][0]["after"]["permissions"])
        self.call("users/S1-U01", "PUT", dict(version=2, name="虚构调整", enabled=True, roleIds=["S1-R-OPS"]))
        self.both_rejected(400, dict(NEW, version=3))

    def test_regular_writes_and_whole_database_restore_after_department_change(self):
        saved = self.call("departments", "POST", NEW)
        key = saved["createdDepartmentId"]
        profile = dict(version=2, name="虚构档案", primaryDepartmentId=key, otherDepartmentIds=["S1-RUN"],
                       enabled=True, roleIds=["S1-R-VIEW"])
        self.call("users", "POST", profile)
        self.call("roles/S1-R-VIEW", "PUT", dict(version=3, assignable=True, code="reader", name="虚构阅读岗"))
        self.call("draft", "PUT", dict(self.plan, version=4, departmentIds=[key]))
        current = self.call()
        history = self.call("history", query=ALL)
        self.assertEqual([h["version"] for h in history], [5, 4, 3, 2])
        for entry in (history[0], history[2]):
            self.assertEqual(entry["labels"][key], "虚构机动组")
        self.assertEqual(history[2]["labels"]["S1-RUN"], "运行一组")
        self.db.commit()
        with closing(sqlite3.connect(":memory:")) as restored:
            self.db.backup(restored)
            restored.row_factory = sqlite3.Row
            organization.initialize(restored)
            self.assertEqual(organization.handle(restored, "GET", "S1", [], {}, "operator", {}), current)
            # 旧服务只推进组织状态，不能在目录已维护后以默认树保存。
            with self.assertRaises(sqlite3.IntegrityError):
                restored.execute("UPDATE organization_state SET draft=NULL,version=version+1 WHERE station='S1'")
            updated = organization.handle(restored, "PUT", "S1", ["departments", key], {}, "operator",
                                          edit(current, key, name="虚构改名"))
            self.assertEqual((updated["version"], updated["draft"]), (6, current["draft"]))
            entries = organization.handle(restored, "GET", "S1", ["history"], ALL, "reviewer", {})
            self.assertEqual(entries[1:], history)
            self.assertEqual(restored.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        self.assertEqual(self.call(), current)

    def test_deep_tree_and_corrupt_directory_cannot_fall_back_to_defaults(self):
        nodes = list(self.initial["departments"])
        for index in range(1100):
            nodes.append(dict(nodes[2], id=f"S1-DV{index + 2}", code=f"T{index}",
                              parentId=nodes[-1]["id"] if index else "S1-RUN"))
        self.db.execute("INSERT INTO organization_departments VALUES('S1',1,?)", (json.dumps(nodes),))
        self.assertEqual(len(self.call("departments")), 1106)
        self.both_rejected(400, edit(self.initial, "S1-PRD", parentId=nodes[-1]["id"]), "S1-PRD")
        self.both_rejected(409, NEW)
        for invalid in ("[]", "{", json.dumps(nodes[1:]), json.dumps(nodes + nodes[:1])):
            self.db.execute("UPDATE organization_departments SET tree=?", (invalid,))
            self.reject(409)
            self.assertEqual(self.db.execute("SELECT tree FROM organization_departments").fetchone()[0], invalid)


class DepartmentHttpTest(unittest.TestCase):
    setUp = test_http.OrganizationHttpTest.setUp
    request = test_http.OrganizationHttpTest.request

    def test_shared_version_and_station_scope(self):
        self.assertEqual(self.request(role="manager", sid="S2")[0], 200)
        self.assertEqual(self.request("/departments", "POST", NEW, sid="S2")[0], 403)
        self.assertEqual(self.request("/departments/preview", "POST", NEW, role="reviewer")[0], 403)
        forecast = self.request("/departments/preview", "POST", NEW)[1]
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.request("/departments", "POST", NEW), range(2)))
        self.assertEqual(sorted(status for status, _ in results), [200, 409])
        saved = self.request()[1]
        self.assertEqual(saved["version"], 2)
        self.assertEqual(self.request("/history")[1], [])
        self.assertEqual(self.request("/history?includeDepartments=true")[1][0]["impact"], forecast)
        change = edit(saved, "S1-DV2", code="DEMO-X")
        draft = dict(saved["baseline"], version=2, departmentIds=["S1-DV2"])
        with ThreadPoolExecutor(max_workers=2) as pool:
            writes = [pool.submit(self.request, "/departments/S1-DV2", "PUT", change),
                      pool.submit(self.request, "/draft", "PUT", draft)]
        results = [future.result() for future in writes]
        self.assertEqual(sorted(status for status, _ in results), [200, 409])
        winner = next(data for status, data in results if status == 200)
        self.assertEqual(winner["version"], 3)
        self.assertEqual(self.request(), (200, winner))
        self.assertEqual([r["version"] for r in self.request("/history?includeDepartments=true")[1]], [3, 2])
        self.assertEqual(self.request("/history?includeDepartments=true", role="manager", sid="S2"), (200, []))

    def test_failed_history_rolls_back_tree_version_and_receipt(self):
        for path, method, body in (("/departments", "POST", NEW),
                                   ("/departments/S1-DV2", "PUT", dict(NEW, version=2, code="NEXT"))):
            original = self.request()
            records = self.request("/history?includeDepartments=true")
            with closing(sqlite3.connect(self.path)) as db, db:
                db.execute("""CREATE TRIGGER reject_department BEFORE INSERT ON organization_history
                              WHEN NEW.kind='department' BEGIN SELECT RAISE(ABORT,'虚构历史失败'); END""")
            self.assertEqual(self.request(path, method, body)[0], 503)
            self.assertEqual(self.request(), original)
            self.assertEqual(self.request("/history?includeDepartments=true"), records)
            with closing(sqlite3.connect(self.path)) as db, db:
                db.execute("DROP TRIGGER reject_department")
            self.assertEqual(self.request(path, method, body)[0], 200)
