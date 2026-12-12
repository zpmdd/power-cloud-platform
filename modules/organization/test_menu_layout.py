"""虚构导航预览与独立菜单版本。全部使用临时库、回环服务和运行时生成的虚构身份。"""
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta

import test_accounts_http
from modules import organization

if __package__:
    from . import test_http, test_organization
else:
    import test_http
    import test_organization


LAYOUT = "menu-layout"
NAV = LAYOUT + "/navigation"
HISTORY = LAYOUT + "/history"


def payload(layout, **edits):
    nodes = []
    for item in layout["nodes"]:
        fields = {key: item[key] for key in ("id", "parentId", "enabled", "sort")}
        nodes.append({**fields, **edits.get(item["id"], {})})
    return dict(version=layout["version"], nodes=nodes)


def moved(layout):
    return payload(layout, daily=dict(parentId="work", sort=1), monthly=dict(sort=1),
                   plans=dict(sort=2), tasks=dict(sort=3), energy=dict(enabled=False))


def by_id(layout):
    return {node["id"]: node for node in layout["nodes"]}


class MenuLayoutTest(unittest.TestCase):
    setUp = test_organization.OrganizationTest.setUp
    call = test_organization.OrganizationTest.call
    reject = test_organization.OrganizationTest.reject

    def navigation(self, code):
        return self.call(NAV, query={"roleId": ["S1-R-" + code]})

    def test_default_layout_and_every_original_role_are_read_only(self):
        changes = self.db.total_changes
        self.assertIs(self.initial["menuLayoutEditing"], True)
        menus = self.initial["menus"]
        self.assertEqual((len(menus), sum(n["parentId"] is None for n in menus),
                          sum(len(n["actions"]) for n in menus)), (19, 5, 33))
        base = dict(stationId="S1", version=1, fictional=True, applied=False)
        for role in ("operator", "reviewer", "manager"):
            self.assertEqual(self.call(LAYOUT, role=role),
                             dict(base, savedAt=None, nodes=[dict(m, enabled=True) for m in menus]))
            self.assertEqual(self.call(NAV, role=role), dict(base, roleId=None, nodes=menus))
            self.assertEqual(self.call(HISTORY, role=role), [])
        for role in self.initial["roles"]:
            query = {"roleId": [role["id"]]}
            self.assertEqual(self.call(NAV, query=query),
                             dict(base, roleId=role["id"], nodes=self.call("menus", query=query)))
        self.assertEqual(self.db.total_changes, changes)
        self.assertEqual(self.db.execute("SELECT * FROM organization_menu_layouts").fetchall(), [])

    def test_move_daily_hide_monthly_keep_role_actions_and_original_positions(self):
        original = self.call(LAYOUT)
        proposal = moved(original)
        proposal["nodes"].reverse()
        saved = self.call(LAYOUT, "PUT", proposal)
        self.assertEqual(saved, self.call(LAYOUT))
        self.assertEqual(saved["version"], 2)
        self.assertEqual(datetime.fromisoformat(saved["savedAt"]).utcoffset(), timedelta(hours=8))
        self.assertEqual([n["id"] for n in saved["nodes"] if n["parentId"] == "work"], ["daily", "plans", "tasks"])
        self.assertTrue(by_id(saved)["monthly"]["enabled"])
        self.assertNotIn("monthly", by_id(self.call(NAV)))
        ops = self.navigation("OPS")
        self.assertEqual((ops["roleId"], ops["version"]), ("S1-R-OPS", 2))
        self.assertEqual(set(by_id(ops)["daily"]["actions"]), {"daily.read", "daily.edit"})
        self.assertEqual((by_id(ops)["work"]["sort"], by_id(ops)["daily"]["sort"]), (4, 1))
        self.assertNotIn("energy", by_id(ops))
        self.assertTrue(all("enabled" not in n for n in ops["nodes"]))
        self.assertEqual(set(by_id(self.navigation("LEGACY"))["daily"]["actions"]), {"daily.read"})
        self.assertEqual(set(by_id(self.navigation("DATA"))["daily"]["actions"]), {"daily.read", "daily.export"})
        self.assertEqual([(n["id"], n["sort"]) for n in self.navigation("LEAD")["nodes"]
                          if n["parentId"] == "work"], [("plans", 2), ("tasks", 3)])
        self.assertEqual(self.navigation("PROD")["nodes"], self.call("menus", query={"roleId": ["S1-R-PROD"]}))
        self.assertEqual(self.call(), self.initial)
        self.assertEqual(self.call("menus"), self.initial["menus"])
        hidden = self.call(LAYOUT, "PUT", payload(saved, daily=dict(enabled=False)))
        self.assertNotIn("work", by_id(self.navigation("OPS")))
        self.assertNotIn("daily", by_id(self.navigation("LEGACY")))
        self.assertIn("work", by_id(self.navigation("LEAD")))
        self.assertFalse(by_id(hidden)["daily"]["enabled"])
        self.assertEqual(self.call("menus", query={"roleId": ["S1-R-OPS"]})[-1]["id"], "monthly")

    def test_groups_reorder_empty_groups_and_preserved_child_switches(self):
        layout = self.call(LAYOUT)
        changed = self.call(LAYOUT, "PUT", payload(layout, system=dict(sort=4), work=dict(sort=1, enabled=False),
                                                     tasks=dict(enabled=False)))
        self.assertEqual([n["id"] for n in changed["nodes"][:3]], ["work", "plans", "tasks"])
        self.assertNotIn("plans", by_id(self.call(NAV)))
        self.assertTrue(by_id(changed)["plans"]["enabled"])
        self.assertFalse(by_id(changed)["tasks"]["enabled"])
        reopened = self.call(LAYOUT, "PUT", payload(changed, work=dict(enabled=True)))
        self.assertEqual([n["id"] for n in self.call(NAV)["nodes"][:2]], ["work", "plans"])
        self.assertNotIn("tasks", by_id(self.call(NAV)))
        empty = self.call(LAYOUT, "PUT", payload(reopened, plans=dict(parentId="energy", sort=3),
                                                 tasks=dict(parentId="energy", sort=4)))
        self.assertIn("work", by_id(empty))
        self.assertNotIn("work", by_id(self.call(NAV)))
        off = {n["id"]: dict(enabled=False) for n in empty["nodes"] if n["parentId"] is None}
        self.call(LAYOUT, "PUT", payload(empty, **off))
        self.assertEqual(self.call(NAV)["nodes"], [])
        self.assertEqual(self.navigation("OPS")["nodes"], [])
        self.assertEqual(self.call("menus"), self.initial["menus"])

    def test_payload_requires_exact_node_set_types_levels_and_sibling_order(self):
        initial = self.call(LAYOUT)
        valid = moved(initial)
        rows = valid["nodes"]
        before = self.db.total_changes
        for body in ({}, dict(nodes=rows), dict(version=1), dict(valid, stationId="S1"),
                     dict(valid, nodes=None), dict(valid, nodes={}), dict(valid, nodes=rows[1:]),
                     dict(valid, nodes=rows + [rows[1]]), dict(valid, nodes=[rows[1], *rows[1:]]),
                     dict(valid, nodes=[None, *rows[1:]]), dict(valid, nodes=initial["nodes"]),
                     dict(version=1, nodes=payload(initial)["nodes"][::-1])):
            self.reject(400, LAYOUT, "PUT", body)
        for version in (0, -1, 1.0, True, "1", None):
            self.reject(400, LAYOUT, "PUT", dict(valid, version=version))
        for field in rows[0]:
            self.reject(400, LAYOUT, "PUT", dict(valid, nodes=[{k: v for k, v in rows[0].items() if k != field},
                                                               *rows[1:]]))
        for patch in (dict(id="other"), dict(id=[]), dict(component="other"), dict(name="虚构覆盖"),
                      dict(actions={}), dict(enabled="false"), dict(enabled=1), dict(enabled=None),
                      dict(sort=True), dict(sort=1.0), dict(sort=0), dict(sort=-1), dict(sort="1"),
                      dict(sort=2), dict(sort=9), dict(parentId=None), dict(parentId="users"),
                      dict(parentId="daily"), dict(parentId=[]), dict(parentId="unknown")):
            with self.subTest(patch=patch):
                self.reject(400, LAYOUT, "PUT", payload(initial, users=patch))
        for patch in (dict(parentId="work"), dict(parentId="tasks"), dict(sort=2), dict(sort=6)):
            self.reject(400, LAYOUT, "PUT", payload(initial, system=patch))
        self.reject(409, LAYOUT, "PUT", dict(valid, version=2))
        self.assertEqual(self.call(HISTORY), [])
        self.assertEqual(self.call(LAYOUT), initial)
        self.assertEqual(before, self.db.total_changes)

    def test_invalid_queries_wrong_roles_and_stations(self):
        body = moved(self.call(LAYOUT))
        for value in ([""], [" "], ["S1-R-OPS", "S1-R-OPS"], []):
            self.reject(400, NAV, query={"roleId": value})
        for key in ("S2-R-OPS", "S1-R-MISSING", "OPS"):
            self.reject(404, NAV, query={"roleId": [key]})
        for path in (LAYOUT, HISTORY, NAV):
            self.reject(400, path, query={"roleId": ["S1-R-OPS"], "extra": ["1"]})
            self.reject(403, path, sid="S2")
        self.reject(404, LAYOUT + "/other")
        self.reject(404, LAYOUT, "POST", body)
        self.reject(400, LAYOUT, "PUT", body, query={"version": ["1"]})
        self.reject(403, LAYOUT, "PUT", body, sid="S2")
        for role in ("reviewer", "manager"):
            self.reject(403, LAYOUT, "PUT", body, role=role)
        self.assertEqual(self.call(HISTORY), [])

    def test_organization_writes_and_layout_history_are_independent(self):
        # 先维护部门，让本次隔离验证同时覆盖已有目录版本保护。
        directory = self.call("departments", "POST", dict(version=1, name="虚构示例部", code="DEMO",
                                                           parentId="S1-HQ", kind="部门", enabled=True))
        draft = dict(self.plan, version=directory["version"], departmentIds=[directory["createdDepartmentId"]])
        before = self.call()
        first = self.call(LAYOUT)
        second = self.call(LAYOUT, "PUT", moved(first))
        self.assertEqual(self.call(), before)
        self.assertEqual(self.call("history"), [])
        self.assertEqual(len(self.call("history", query={"includeDepartments": ["true"]})), 1)
        self.reject(409, LAYOUT, "PUT", moved(first))
        saved = self.call("draft", "PUT", draft)
        self.assertEqual(saved["version"], 3)
        self.assertEqual(self.call(LAYOUT), second)
        plan_history = self.call("history")
        role = self.call("roles/S1-R-OPS")
        self.call("roles/S1-R-OPS", "PUT", dict(version=3, name="虚构停分配岗位", code=role["code"], assignable=False))
        self.assertEqual(set(by_id(self.navigation("OPS"))["daily"]["actions"]), {"daily.read", "daily.edit"})
        directory = self.call()
        third = self.call(LAYOUT, "PUT", payload(second, work=dict(enabled=False)))
        earlier = self.call(HISTORY)
        self.assertEqual(earlier, [
            dict(stationId="S1", version=b["version"], fictional=True, applied=False,
                 at=b["savedAt"], before=a["nodes"], after=b["nodes"])
            for a, b in ((second, third), (first, second))
        ])
        # 按最新菜单版回用 V1，原始快照与原始版本不变。
        restored = self.call(LAYOUT, "PUT", payload(dict(version=3, nodes=earlier[-1]["before"])))
        self.assertEqual((restored["nodes"], restored["version"]), (first["nodes"], 4))
        self.assertEqual(self.call(HISTORY)[1:], earlier)
        self.assertEqual(self.call(HISTORY)[0]["before"], third["nodes"])
        self.assertEqual(self.call(HISTORY)[0]["after"], first["nodes"])
        self.assertEqual(self.call(), directory)
        self.assertEqual(self.call("history")[1:], plan_history)
        self.assertEqual(self.call("preview"), directory["preview"])
        self.assertEqual(self.call("menus"), self.call(NAV)["nodes"])

    def test_reopen_old_schema_and_continue_on_a_restored_copy(self):
        # 旧业务库没有菜单表，启动只建表，不写入默认版本。
        self.call("draft", "PUT", self.plan)
        original = self.call()
        self.db.execute("DROP TABLE organization_menu_layouts")
        organization.initialize(self.db)
        self.assertEqual(self.call(), original)
        self.assertEqual(self.call(HISTORY), [])
        initial = self.call(LAYOUT)
        saved = self.call(LAYOUT, "PUT", moved(initial))
        revisions = self.call(HISTORY)
        self.db.commit()
        with closing(sqlite3.connect(":memory:")) as restored:
            self.db.backup(restored)
            restored.row_factory = sqlite3.Row
            organization.initialize(restored)
            organization.initialize(restored)
            self.assertEqual(organization.handle(restored, "GET", "S1", [LAYOUT], {}, "reviewer", {}), saved)
            reverted = organization.handle(restored, "PUT", "S1", [LAYOUT], {}, "operator",
                                           payload(dict(initial, version=2)))
            self.assertEqual((reverted["version"], reverted["nodes"]), (3, initial["nodes"]))
            rows = organization.handle(restored, "GET", "S1", [LAYOUT, "history"], {}, "reviewer", {})
            self.assertEqual(rows[1:], revisions)
            self.assertEqual(restored.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        self.assertEqual(self.call(LAYOUT), saved)
        self.assertEqual(self.call(), original)

    def test_damaged_layout_is_not_an_empty_or_default_navigation(self):
        saved = self.call(LAYOUT, "PUT", moved(self.call(LAYOUT)))
        for raw in ("{", "[]", "[null]"):
            self.db.execute("UPDATE organization_menu_layouts SET after_nodes=?", (raw,))
            for path in (LAYOUT, NAV, HISTORY):
                self.reject(409, path)
            self.reject(409, LAYOUT, "PUT", payload(saved, daily=dict(enabled=False)))
            self.assertEqual(self.call("menus"), self.initial["menus"])
            self.assertEqual(self.db.execute("SELECT after_nodes FROM organization_menu_layouts").fetchall()[0][0], raw)


class MenuHttpTest(unittest.TestCase):
    setUp = test_accounts_http.AccountServerTest.setUp
    start = test_accounts_http.AccountServerTest.start
    request = test_accounts_http.AccountServerTest.request
    login = test_accounts_http.AccountServerTest.login

    def test_roles_and_station_separation_in_both_modes(self):
        for local in (False, True):
            with self.subTest(local=local):
                self.start(local)
                roles = ("operator", "reviewer", "manager")
                tokens = {role: self.login(role, "S1") for role in roles} if local else {}
                if local:
                    tokens["other"] = self.login("manager", "S2")
                    self.request("stations/S1/organization/menu-layout", status=401)

                def call(path, role="operator", sid="S1", body=None, status=200):
                    headers = {} if local else {"X-Demo-Role": "manager" if role == "other" else role}
                    response = self.request(f"stations/{sid}/organization/{path}", tokens.get(role),
                                            headers=headers, method="PUT" if body is not None else "GET",
                                            body=body, status=status)
                    if status >= 400:
                        self.assertTrue(response["error"].strip())
                    return response

                site = call(LAYOUT, "other", "S2")
                initial = call(LAYOUT)
                proposal = moved(initial)
                for role in ("reviewer", "manager"):
                    call(LAYOUT, role, body=proposal, status=403)
                call(LAYOUT, "operator", "S2", proposal, 403)
                call(NAV + "?roleId=S2-R-OPS", status=404)
                call(NAV + "?roleId=", status=400)
                call(NAV + "?roleId=S1-R-OPS&roleId=S1-R-LEAD", status=400)
                saved = call(LAYOUT, body=proposal)
                call(LAYOUT, body=proposal, status=409)
                for role in roles:
                    self.assertEqual(call(LAYOUT, role), saved)
                    self.assertEqual(call(HISTORY, role)[0]["after"], saved["nodes"])
                    self.assertEqual(call(NAV + "?roleId=S1-R-OPS", role)["version"], 2)
                self.assertEqual(call(LAYOUT, "other", "S2"), site)
                self.assertEqual(call(HISTORY, "other", "S2"), [])
                self.assertEqual(call(NAV + "?roleId=S2-R-OPS", "other", "S2")["version"], 1)
                if local:
                    call(LAYOUT, "other", status=403)


class MenuConcurrencyTest(unittest.TestCase):
    setUp = test_http.OrganizationHttpTest.setUp
    request = test_http.OrganizationHttpTest.request

    def test_conflict_does_not_lock_the_organization_draft(self):
        directory = self.request()[1]
        original = self.request("/" + LAYOUT)[1]
        draft = dict(directory["baseline"], version=directory["version"])
        with ThreadPoolExecutor(max_workers=3) as pool:
            layouts = [pool.submit(self.request, "/" + LAYOUT, "PUT", data)
                       for data in (moved(original), payload(original, system=dict(enabled=False)))]
            proposal = pool.submit(self.request, "/draft", "PUT", draft)
        results = [r.result() for r in layouts]
        self.assertEqual(sorted(status for status, _ in results), [200, 409])
        self.assertEqual(proposal.result()[0], 200)
        self.assertEqual(self.request(), proposal.result())
        self.assertEqual(self.request("/" + LAYOUT), next(row for row in results if row[0] == 200))
        self.assertEqual([row["version"] for row in self.request("/" + HISTORY)[1]], [2])
        self.assertEqual([row["kind"] for row in self.request("/history")[1]], ["draft"])

    def test_failed_append_can_be_retried_at_same_version(self):
        initial = self.request("/" + LAYOUT)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("""CREATE TRIGGER fail_menu BEFORE INSERT ON organization_menu_layouts
                          BEGIN SELECT RAISE(ABORT,'虚构失败'); END""")
        body = moved(initial[1])
        self.assertEqual(self.request("/" + LAYOUT, "PUT", body)[0], 503)
        self.assertEqual(self.request("/" + LAYOUT), initial)
        self.assertEqual(self.request("/" + HISTORY), (200, []))
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("DROP TRIGGER fail_menu")
        self.assertEqual(self.request("/" + LAYOUT, "PUT", body)[1]["version"], 2)
