"""用独立的虚构样例库在回环随机端口复验统一入口。"""
import json
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import urlsplit

import server
import test_accounts_http
from domain import Problem
from modules import organization


class QuietHandler(server.Handler):
    def log_message(self, *args):
        pass


class OrganizationHttpTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "organization.sqlite"
        http = server.create_server(self.path)
        http.RequestHandlerClass = QuietHandler
        self.addCleanup(http.server_close)
        self.address = http.server_address
        thread = threading.Thread(target=http.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(http.shutdown)

    def initialize(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.row_factory = sqlite3.Row
            organization.initialize(db)

    def request(self, suffix="", method="GET", body=None, role="operator", sid="S1"):
        with closing(HTTPConnection(*self.address, timeout=5)) as conn:
            path = f"/api/stations/{sid}/organization{suffix}"
            conn.request(method, path, json.dumps(body) if body is not None else None,
                         {"X-Demo-Role": role, "Content-Type": "application/json"})
            response = conn.getresponse()
            return response.status, json.load(response)

    def test_scope_and_reopen(self):
        status, snapshot = self.request()
        self.assertEqual(200, status)
        self.assertEqual(403, self.request(sid="S2")[0])
        self.assertEqual(200, self.request(sid="S2", role="manager")[0])
        proposal = dict(snapshot["baseline"], version=1, departmentIds=["S1-DATA"])
        self.assertEqual(403, self.request("/draft", "PUT", proposal, "manager")[0])
        self.assertEqual(403, self.request("/draft", "PUT", proposal, "reviewer")[0])
        self.assertEqual(404, self.request("/menus?roleId=S2-R-OPS")[0])
        expected = self.request("/preview", "POST", proposal)[1]
        status, saved = self.request("/draft", "PUT", proposal)
        self.assertEqual(200, status)
        self.assertEqual(dict(expected, version=2), saved["preview"])
        self.initialize()
        self.assertEqual((200, saved), self.request(role="reviewer"))
        self.assertEqual(403, self.request(sid="S2")[0])
        self.assertIsNone(self.request(role="manager", sid="S2")[1]["draft"])

    def test_station_choices_are_excluded_from_the_plan(self):
        snapshot = self.request()[1]
        plan = dict(snapshot["baseline"], version=snapshot["version"], departmentIds=["S1-DATA"])
        for path, method in (("/preview", "POST"), ("/draft", "PUT")):
            for extra, expected in ((dict(stationIds=["S1"]), 400),
                                    (dict(stationIds=["S1", "S2"]), 400),
                                    (dict(departmentIds=["S2-DATA"]), 404)):
                status, result = self.request(path, method, dict(plan, **extra))
                self.assertEqual(status, expected)
                self.assertTrue(result["error"].strip())
        self.assertEqual((200, snapshot), self.request())
        self.assertEqual((200, []), self.request("/history"))
        self.assertEqual(403, self.request(sid="S2")[0])

    def test_competing_profile_and_draft_writes(self):
        plan = dict(self.request()[1]["baseline"], version=1, departmentIds=[])
        user = dict(version=1, enabled=False, roleIds=[])
        with ThreadPoolExecutor(max_workers=2) as pool:
            requests = [pool.submit(self.request, "/users/S1-U01", "PUT", user),
                        pool.submit(self.request, "/draft", "PUT", plan)]
        results = [r.result() for r in requests]
        self.assertEqual([200, 409], sorted(status for status, data in results))
        winner = next(data for status, data in results if status == 200)
        self.assertEqual(2, winner["version"])
        self.assertEqual((200, winner), self.request())
        code, entries = self.request("/history")
        self.assertEqual(200, code)
        self.assertEqual([winner["version"]], [entry["version"] for entry in entries])

    def test_history_and_station_intersection_at_business_boundary(self):
        # 只用统一入口提供的角色和额外站点范围，无需连接身份服务。
        with closing(sqlite3.connect(self.path)) as db, db:
            db.row_factory = sqlite3.Row
            path = "/api/stations/S1/organization"
            body = dict(version=1, name="样例晨星", enabled=False, roleIds=[])
            for actor, allowed, method, suffix in (
                    ("manager", ["S2"], "GET", "/history"),
                    ("operator", ["S2"], "PUT", "/users/S1-U01"),
                    ("reviewer", ["S1"], "PUT", "/users/S1-U01"),
                    ("manager", ["S1"], "PUT", "/users/S1-U01")):
                with self.assertRaises(Problem) as exc:
                    server.route(db, method, urlsplit(path + suffix), actor, body, allowed)
                self.assertEqual(403, exc.exception.status)
            saved = server.route(db, "PUT", urlsplit(path + "/users/S1-U01"), "operator", body, ["S1"])
            self.assertEqual(2, saved["version"])
        self.assertEqual((200, []), self.request("/history", role="manager", sid="S2"))
        code, records = self.request("/users/S1-U01/history", role="reviewer")
        self.assertEqual(200, code)
        self.assertEqual(1, len(records))
        self.assertEqual("样例晨星", records[0]["after"]["name"])
        self.assertEqual(403, self.request("/history", sid="S2")[0])
        self.assertEqual(404, self.request("/users/S2-U01/history")[0])
        self.assertEqual((200, []), self.request("/users?enabled=true&roleId=S1-R-OPS"))
        self.assertEqual(400, self.request("/roles?createdFrom=bad")[0])


class LoginActionsTest(unittest.TestCase):
    """空草案下，展示的台账与生产动作仍应和本站各登录角色的正常业务一致。"""
    setUp = test_accounts_http.AccountServerTest.setUp
    start = test_accounts_http.AccountServerTest.start
    login = test_accounts_http.AccountServerTest.login
    request = test_accounts_http.AccountServerTest.request

    def exercise(self, local):
        self.start(local)
        roles = ("operator", "reviewer", "manager")
        identities = {role: self.login(role, "S1") for role in roles} if local else {}

        def call(role, path, method="GET", body=None, status=200, sid="S1"):
            result = self.request(f"stations/{sid}/{path}", identities.get(role), method=method, body=body,
                                  headers={} if local else {"X-Demo-Role": role}, status=status)
            if status >= 400:
                self.assertTrue(result["error"].strip())
            return result

        snapshot = call("operator", "organization")
        for role in roles:
            sites = self.request("stations", identities.get(role), headers={} if local else {"X-Demo-Role": role})
            expected = ["S1", "S2"] if role == "manager" and not local else ["S1"]
            self.assertCountEqual([site["id"] for site in sites], expected)
            self.assertTrue(all(site["name"].strip() for site in sites))
            self.assertEqual(call(role, "organization/departments"), snapshot["departments"])
            self.assertEqual(call(role, "organization/history"), [])
        self.assertEqual(call("operator", "organization"), snapshot)
        matrix = snapshot["loginActions"]
        guide = snapshot["loginGuide"]
        plan = dict(version=snapshot["version"], departmentIds=[], roleIds=[], userIds=[])
        saved = call("operator", "organization/draft", "PUT", plan)
        self.assertFalse(saved["applied"])
        self.assertFalse(any(row["after"]["permissions"] for row in saved["preview"]["users"]))
        self.assertEqual(saved["loginActions"], matrix)
        self.assertEqual(saved["loginGuide"], guide)
        call("operator", "organization/draft", "PUT", plan, 409)
        call("operator", "organization", status=403, sid="S2")
        if local:
            call("manager", "organization", status=403, sid="S2")

        def change(code, path, body, method="POST"):
            actor, = [role for role in roles if code in matrix[role] or code in guide["productionPlans"][role]]
            for role in roles:
                if role != actor:
                    call(role, path, method, body, 403)
            return call(actor, path, method, body)

        register = "assets/register"
        record = call("operator", register)[0]
        path = register + "/" + record.pop("id")
        del record["stationId"]
        change("device.update", path, dict(record, note="虚构登记调整"), "PUT")
        csv = call("operator", register + "/export")
        for role in roles:
            self.assertIn("device.export", matrix[role])
            self.assertEqual(call(role, register + "/export"), csv)
        text = csv.replace("虚构登记调整", "虚构导入调整")
        trial = change("device.import", register + "/import", dict(csv=text, preview=True))
        change("device.import", register + "/import", dict(csv=text, preview=False, previewId=trial["previewId"]))
        self.assertEqual(call("reviewer", path)["note"], "虚构导入调整")

        self.check_plans_and_import(guide, call, change)
        direct = change("production.assign", "production/tasks", dict(planId="S1-PP1"))
        adjusted = change("production.reschedule", f"production/tasks/{direct['id']}",
                          dict(version=direct["version"], startDate="2026-11-03", endDate="2026-11-08",
                               reason="虚构调期"), "PUT")
        self.assertEqual(adjusted["startDate"], "2026-11-03")
        proposal = dict(planId="S1-PP1", planVersion=1, startDate="2026-11-01", endDate="2026-11-02",
                        requestId="fictional-plan", note="虚构申请")
        request = change("production.request", "production/requests", proposal)
        approved = change("production.preapprove", f"production/requests/{request['id']}/actions",
                          dict(action="approve", version=request["version"], note="虚构意见"))
        task = f"production/tasks/{approved['taskId']}"
        sent = change("production.execute", task + "/actions", dict(action="submit", version=1, note="虚构结果"))
        change("production.review", task + "/actions", dict(action="archive", version=sent["version"], note=""))
        self.assertEqual(call("reviewer", "tasks"), [])
        for role in roles:
            self.assertEqual(call(role, task)["status"], "archived")
            self.assertEqual(call(role, "organization"), saved)
            self.assertEqual(len(call(role, "organization/history")), 1)

    def check_plans_and_import(self, guide, call, change):
        plans = "production/plans"
        template = dict(name="虚构整理方案", title="虚构任务", category="资料", months=[11], cycle="单次",
                        items=[dict(id="summary", type="text", label="虚构记录")])
        created = change("production.plan.create", plans, template)
        path = f"{plans}/{created['id']}"
        edit = dict(template, title="虚构任务修订", version=created["version"], reason="虚构调整")
        revised = change("production.plan.update", path, edit, "PUT")
        self.assertEqual(revised["version"], 2)
        self.assertIn("刷新", call("operator", path, "PUT", edit, 409)["error"])
        for role, actions in guide["productionPlans"].items():
            self.assertIn("production.plan.read", actions)
            self.assertIn("production.plan.export", actions)
            self.assertEqual(call(role, path + "/history")[-1]["plan"], revised)
            self.assertEqual(call(role, path)["title"], revised["title"])
            self.assertIn(revised["id"], call(role, plans + "/export"))
            self.assertEqual(call(role, plans + "?q=empty-example"), [])
            self.assertEqual(len(call(role, plans + "/export?q=empty-example").splitlines()), 1)
        call("operator", plans + "/export", status=403, sid="S2")

        action = guide["dispatchImportAction"]
        dispatch = "production/dispatch/import"
        call("operator", dispatch, status=403, sid="S2")
        csv = change(action, dispatch, None, "GET")
        trial = change(action, dispatch, dict(csv=csv, preview=True))
        self.assertTrue(trial["previewId"])
        self.assertEqual(call("reviewer", "production/tasks"), [])
        confirm = dict(csv=csv, preview=False, previewId=trial["previewId"], requestId="fictional-import")
        result = change(action, dispatch, confirm)
        self.assertTrue(result["tasks"])
        self.assertTrue(all(t["status"] == "assigned" and not t.get("approvalRequestId") for t in result["tasks"]))
        self.assertEqual(call("manager", "production/requests"), [])

    def test_demo(self):
        self.exercise(False)

    def test_independent_accounts(self):
        self.exercise(True)


if __name__ == "__main__":
    unittest.main()
