"""使用本机虚构样例核对组织授权草案、登录身份与终端台账的边界。"""
import csv
import io
import secrets
import sys
import unittest
from pathlib import Path

# 支持在仓库根目录直接执行 tests/api 的 unittest discover。
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import test_accounts_http
from identity import create_account, test_business

ORG = "/stations/S1/organization"
TERMINALS = "/stations/S1/terminals"


class OrganizationTerminalsTest(unittest.TestCase):
    # 复用临时库、独立服务进程和登录流程，不继承其他用例。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service

    def request(self, role, path, body=None, status=200, *, method=None):
        data = test_accounts_http.AccountServerTest.request(
            self, path.lstrip("/"), headers=self.headers[role] if role else {},
            method=method or ("POST" if body is not None else "GET"), body=body, status=status)
        if status >= 400:
            self.assertTrue(isinstance(data.get("error"), str) and data["error"].strip())
        return data

    def put(self, path, body, *, role="operator", status=200):
        return self.request(role, path, body, status, method="PUT")

    def observer(self, demo):
        # 管理者可在两站之间切换；另一个仅获二站的管理者用于对照。
        if demo:
            return "manager"
        login = self.request(None, "/login", self.observer_body)
        self.assertEqual(login["role"], "manager")
        self.headers["observer"] = {"Authorization": "Bearer " + login["token"]}
        stations = self.request("observer", "/stations")
        self.assertCountEqual([s["id"] for s in stations], ["S1", "S2"])
        return "observer"

    def other_station(self, observer):
        result = {}
        for resource in ("organization", "organization/history", "terminals",
                         "terminals/people", "terminals/export"):
            path = "/stations/S2/" + resource
            result[resource] = self.request(observer, path)
            if observer != "manager":
                self.assertEqual(self.request("manager", path), result[resource])
        self.assertEqual(result["organization"]["stationId"], "S2")
        self.assertIsNone(result["organization"]["draft"])
        self.assertEqual(result["organization/history"], [])
        self.assertTrue(result["terminals"])
        self.assertTrue(all(t["stationId"] == "S2" for t in result["terminals"]))
        return result

    def assign_profile(self):
        current = self.request("operator", ORG)
        self.assertIsNone(current["draft"])
        roles = {role["code"]: role for role in current["roles"]}
        role = roles["ASSET"]
        person = next(u for u in current["users"] if u["enabled"]
                      and u["roleIds"] == [roles["OPS"]["id"]])
        path = ORG + "/users/" + person["id"]
        renamed = self.put(ORG + "/roles/" + role["id"],
                           dict(version=current["version"], name="虚构资料岗",
                                code="demo_docs", assignable=True))
        self.assertEqual(renamed["version"], current["version"] + 1)
        proposal = dict(version=renamed["version"], departmentIds=[current["ownerDepartmentId"]],
                        roleIds=[role["id"]], userIds=[person["id"]])
        preview = self.request("operator", ORG + "/preview", proposal)
        change = next(u for u in preview["users"] if u["userId"] == person["id"])
        self.assertFalse(preview["applied"])
        self.assertTrue(change["pending"])
        self.assertEqual((change["change"], change["after"]["permissions"]), ("removed", []))
        self.assertEqual(self.request("reviewer", ORG), renamed)
        saved = self.put(ORG + "/draft", proposal)
        self.assertFalse(saved["applied"])
        self.assertEqual(saved["preview"], dict(preview, version=saved["version"]))
        self.assertEqual(self.request("reviewer", ORG + "/preview"), saved["preview"])

        edit = dict(version=saved["version"], enabled=True, roleIds=[role["id"]])
        impact = self.request("operator", path + "/preview", edit)
        self.assertFalse(impact["applied"])
        self.assertIn("file.download", impact["addedPermissions"])
        updated = self.put(path, edit)
        self.assertEqual(self.request("reviewer", path)["roleIds"], edit["roleIds"])
        # 档案与草案共用一个版本，过期草案不能覆盖分配结果。
        self.put(ORG + "/draft", dict(proposal, version=saved["version"], roleIds=[]), status=409)
        self.assertEqual(self.request("operator", ORG), updated)
        return path, dict(edit, version=updated["version"], enabled=False)

    def disable_profile(self, path, edit):
        expected = self.request("operator", path + "/preview", edit)
        self.assertIn("file.download", expected["removedPermissions"])
        self.assertEqual(expected["after"]["permissions"], [])
        state = self.put(path, edit)
        self.assertFalse(state["applied"])
        self.assertFalse(self.request("reviewer", path)["enabled"])
        self.assertTrue(all(not u["after"]["permissions"] for u in state["preview"]["users"]))
        history = self.request("reviewer", ORG + "/history")
        self.assertEqual([(e["kind"], e["version"]) for e in history],
                         [("user", 5), ("user", 4), ("draft", 3), ("role", 2)])
        self.assertTrue(all(not e["applied"] for e in history))
        self.assertEqual(history[0]["impact"], expected)
        self.assertEqual(history[1]["after"], history[0]["before"])
        self.assertEqual(history[-1]["after"]["code"], "DEMO_DOCS")
        return state, history

    def change(self, terminal, action, **fields):
        path = TERMINALS + "/" + terminal["id"]
        body = dict(version=terminal["version"], confirmed=True, **fields)
        changed = self.put(path + "/" + action, body)
        self.assertEqual(changed["version"], terminal["version"] + 1)
        self.assertEqual(self.request("reviewer", path), changed)
        return changed

    def check_duplicate_codes(self, fields, other):
        # 两站的既有编号应给出相同的不可用提示，不能写入第二份档案。
        before = self.request("operator", TERMINALS)
        errors = []
        for row in (before[0], other["terminals"][0]):
            duplicate = dict(fields, code=" " + row["code"].lower() + " ")
            error = self.request("operator", TERMINALS, duplicate, status=400)
            self.assertNotIn(row["code"], error["error"].upper())
            errors.append(error)
        self.assertEqual(errors[0], errors[1])
        self.assertEqual(self.request("operator", TERMINALS), before)

    def exercise(self, demo=False):
        with self.service(demo=demo):
            observer = self.observer(demo)
            other = self.other_station(observer)
            device = self.request("operator", "/stations/S1/devices")[0]
            file_path = "/stations/S1/attachments/" + device["attachmentId"]
            original = self.request("operator", file_path)
            self.assertIn(device["name"], original)
            people = self.request("operator", TERMINALS + "/people")
            self.assertTrue({p["id"] for p in people}.isdisjoint(
                p["id"] for p in other["terminals/people"]))
            first, second = people[:2]
            path, edit = self.assign_profile()
            fields = dict(name="虚构联动终端", taskType="inspection", code="DEMO-LINK")
            self.check_duplicate_codes(fields, other)
            created = self.request("operator", TERMINALS, fields)
            self.assertEqual((created["status"], created["bindingHistory"]), ("disabled", []))
            detail = TERMINALS + "/" + created["id"]
            active = self.change(created, "status", status="enabled")
            bound = self.change(active, "binding", personId=first["id"])
            self.assertEqual(bound["boundPerson"], first)

            state, history = self.disable_profile(path, edit)
            self.assertEqual(self.request("operator", file_path), original)
            self.assertEqual(self.request("operator", TERMINALS + "/people"), people)
            self.assertEqual(self.request("operator", detail), bound)
            self.assertEqual(self.request(observer, detail), bound)
            self.assertEqual(self.other_station(observer), other)
            self.assertEqual([s["id"] for s in self.request("operator", "/stations")], ["S1"])

        # 重启并重新登录，草案无有效站点动作时，运行员仍能维护独立台账。
        with self.service(demo=demo):
            observer = self.observer(demo)
            self.assertEqual(self.request("operator", ORG), state)
            self.assertEqual(self.request("operator", file_path), original)
            self.assertEqual(self.request(observer, detail), bound)
            change = dict(confirmed=True, version=bound["version"], personId=second["id"])
            self.put(detail + "/binding", change, role="reviewer", status=403)
            self.put(detail + "/binding", dict(change, confirmed=False), status=400)
            self.assertEqual(self.request("operator", detail), bound)
            replaced = self.change(bound, "binding", personId=second["id"])
            self.assertEqual(replaced["boundPerson"], second)
            self.put(detail + "/binding", dict(change, personId=None), status=409)
            self.assertEqual(self.request("operator", detail), replaced)
            query = "?code=" + fields["code"]
            export = self.request(observer, TERMINALS + "/export" + query)
            header, row = list(csv.reader(io.StringIO(export)))
            self.assertEqual((row[0], row[2], row[6]), ("S1", fields["code"], "4"))
            self.assertFalse(any(p[k] in export for p in people for k in ("id", "name")))
            self.assertEqual(self.request(observer, "/stations/S2/terminals" + query), [])
            empty = self.request(observer, "/stations/S2/terminals/export" + query)
            self.assertEqual(list(csv.reader(io.StringIO(empty))), [header])

            stopped = self.change(replaced, "status", status="disabled")
            self.assertIsNone(stopped["boundPerson"])
            self.put(detail + "/binding", dict(change, version=stopped["version"]), status=409)
            resumed = self.change(stopped, "status", status="enabled")
            self.assertIsNone(resumed["boundPerson"])
            rebound = self.change(resumed, "binding", personId=first["id"])
            released = self.change(rebound, "binding", personId=None)
            self.assertIsNone(released["boundPerson"])
            records = released["bindingHistory"]
            self.assertEqual([(h["personId"], h["boundVersion"], h["endVersion"], h["endReason"])
                              for h in records], [(first["id"], 7, 8, "unbound"),
                                                 (second["id"], 4, 5, "disabled"),
                                                 (first["id"], 3, 4, "replaced")])
            self.assertEqual(records[2]["endedAt"], records[1]["boundAt"])
            self.assertEqual(self.request("reviewer", ORG + "/history"), history)
            self.assertEqual(self.other_station(observer), other)
            self.assertEqual(self.request(observer, detail), released)

    def test_independent_accounts(self):
        self.observer_body = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
        create_account(self.accounts, **self.observer_body, role="manager", stations=["S1", "S2"])
        self.exercise()

    def test_demo_roles(self):
        self.exercise(demo=True)


if __name__ == "__main__":
    unittest.main()
