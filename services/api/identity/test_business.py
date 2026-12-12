"""在独立本机 HTTP 服务中验证虚构账号的巡检业务和重启回读。"""
import json
import multiprocessing
import secrets
import tempfile
import unittest
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from pathlib import Path

from identity import create_account
from server import Handler, create_server

TASKS = "/stations/S1/tasks"
SITES = {"operator": "S1", "reviewer": "S1", "manager": "S2"}


def answers(items, revised):
    result = []
    for item in items:
        kind = item["inputType"]
        if kind == "choice":
            value = item["options"][1 if revised else 0]
        elif kind == "multiChoice":
            value = item["options"][:2 if revised else 1]
        elif kind == "number":
            value = "4" if revised else "3"
        elif kind == "text":
            value = "虚构补充说明" if revised else "虚构初次说明"
        else:
            raise AssertionError("未知的巡检填报类型")
        result.append(dict(itemId=item["id"], value=value))
    return result


class QuietHandler(Handler):
    def log_request(self, *args):
        pass


def serve(db, accounts, pipe):
    # 由系统分配回环端口。父进程关闭管道后退出，重启时不复用任何进程内状态。
    with pipe, create_server(db, accounts_path=accounts) as server:
        server.RequestHandlerClass = QuietHandler
        server.timeout = 0.05
        pipe.send(server.server_port)
        while not pipe.poll():
            server.handle_request()


class BusinessTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.business = Path(tmp.name) / "business.sqlite"
        self.accounts = Path(tmp.name) / "accounts.sqlite"
        self.demo = Path(tmp.name) / "demo.sqlite"
        self.users = {}
        for role, site in SITES.items():
            body = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
            create_account(self.accounts, **body, role=role, stations=[site])
            self.users[role] = body

    @contextmanager
    def service(self, *, demo=False):
        ctx = multiprocessing.get_context("spawn")
        parent, child = ctx.Pipe()
        storage = (self.demo, None) if demo else (self.business, self.accounts)
        with parent, child:
            process = ctx.Process(target=serve, args=(*storage, child))
            process.start()
            child.close()
            self.headers = {}
            try:
                self.assertTrue(parent.poll(15), "临时服务未按时启动")
                self.port = parent.recv()
                if demo:
                    self.headers = {role: {"X-Demo-Role": role} for role in SITES}
                else:
                    for role, site in SITES.items():
                        login = self.request(None, "/login", self.users[role])
                        self.assertTrue(login["username"] == self.users[role]["username"])
                        self.assertEqual((login["role"], login["stations"]), (role, [site]))
                        self.headers[role] = {"Authorization": "Bearer " + login["token"]}
                        stations = self.request(role, "/stations")
                        self.assertEqual([s["id"] for s in stations], [site])
                yield
            finally:
                self.headers.clear()
                parent.close()
                process.join(5)
                if process.is_alive():
                    process.terminate()
                    process.join()
                exitcode = process.exitcode
                process.close()
                self.assertEqual(exitcode, 0, "临时服务异常退出")

    def request(self, role, path, body=None, status=200):
        method = "POST" if body is not None else "GET"
        headers = dict(self.headers[role]) if role else {}
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body, ensure_ascii=False).encode()
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request(method, "/api" + path, body, headers)
            response = client.getresponse()
            self.assertEqual(response.status, status, f"{method} {path}")
            data = json.loads(response.read())
        if status >= 400:
            self.assertTrue(isinstance(data.get("error"), str) and data["error"].strip())
        return data

    def assert_views(self, archived):
        for role in ("operator", "reviewer"):
            rows = self.request(role, TASKS)
            self.assertCountEqual([r["id"] for r in rows], [t["id"] for t in archived])
            self.assertTrue(all(row in archived for row in rows), "列表与归档任务不一致")
        for task in archived:
            path = f"/stations/S1/inspections/{task['id']}/history"
            detail = self.request("reviewer", path)
            self.assertEqual((detail["version"], detail["status"]), (5, "archived"))
            self.assertEqual((detail["submitCount"], detail["returnCount"]), (2, 1))
            self.assertTrue(all(detail[k] == v for k, v in task.items()), "巡检历史有变化")
        self.assertEqual(len(self.request("manager", "/stations/S2/tasks")), 0)
        view = self.request("manager", "/stations/S2/inspections")
        self.assertEqual((view["stationId"], view["summary"]["total"]), ("S2", 0))
        self.assertEqual(len(view["items"]), 0)
        plans = self.request("manager", "/stations/S2/standards/plans")["items"]
        self.assertTrue(plans)
        for plan in plans:
            self.assertEqual((plan["stationId"], plan["taskCount"], plan["executedCount"]),
                             ("S2", 0, 0))

    def workflow(self, assignment):
        task = self.request("operator", TASKS, assignment)
        self.assertEqual((task["stationId"], task["planId"]), ("S1", assignment["planId"]))
        self.assertEqual((task["status"], task["version"]), ("assigned", 1))
        self.assertEqual([(h["action"], h["role"]) for h in task["history"]], [("assign", "operator")])
        items = task.get("inspectionItems", [])
        if "planVersion" in assignment:
            self.assertTrue(items, "按版本派单时缺少巡检项目")
            self.assertTrue(all(task[key] == val for key, val in assignment.items()))
            self.assertTrue(all(isinstance(i["id"], str) and i["id"] for i in items))
            self.assertEqual(len({item["id"] for item in items}), len(items))
        else:
            self.assertFalse(items, "旧式派单应保留纯文字填报")
        path = f"{TASKS}/{task['id']}/actions"
        steps = [
            ("operator", "submit", "虚构首次填报", "submitted"),
            ("reviewer", "return", "虚构退回意见", "returned"),
            ("operator", "submit", "虚构补充填报", "submitted"),
            ("reviewer", "archive", "虚构归档意见", "archived"),
        ]
        for version, (role, action, note, expected) in enumerate(steps, 1):
            self.assertTrue(task in self.request(role, TASKS), "操作前未读到最新版本")
            body = dict(action=action, note=note, version=task["version"])
            if items and action == "submit":
                body["answers"] = answers(items, revised=version == 3)
            if version == 1:
                incomplete = dict(body, answers=body["answers"][:-1]) if items else dict(body, note="")
                self.request(role, path, incomplete, status=400)
            if version == 4:
                # 审核员仍持有首次提交版本，不能用它归档重提后的结果。
                self.request(role, path, dict(body, version=2), status=409)
            if version in (1, 4):
                self.assertTrue(task in self.request(role, TASKS), "失败的请求改写了任务")
            previous = task
            task = self.request(role, path, body)
            self.assertEqual(task["id"], previous["id"])
            self.assertEqual((task["status"], task["version"]), (expected, version + 1))
            self.assertTrue(task["history"][:-1] == previous["history"], "已有历史被改写")
            event = task["history"][-1]
            self.assertEqual((event["action"], event["role"], event["note"]), (action, role, note))
            self.assertEqual(task["result"], note if action == "submit" else previous["result"])
            if items:
                self.assertTrue(all(task[key] == val for key, val in assignment.items()))
                self.assertEqual(task["inspectionItems"], items)
                if action == "submit":
                    self.assertEqual(event["answers"], body["answers"])
                    self.assertEqual(task["answers"], body["answers"])
                else:
                    self.assertEqual(task["answers"], previous["answers"])
        return task

    def test_text_workflow_and_separate_databases(self):
        with self.service(demo=True):
            plan = self.request("operator", "/stations/S1/plans")[0]
            demo = self.workflow(dict(planId=plan["id"]))
        with self.service():
            self.assert_views([])
            plan = self.request("operator", "/stations/S1/plans")[0]
            archived = self.workflow(dict(planId=plan["id"]))
            self.assertNotEqual(archived["id"], demo["id"])
            self.assert_views([archived])
        with self.service():
            self.assert_views([archived])
        with self.service(demo=True):
            self.assertTrue(self.request("reviewer", TASKS) == [demo], "演示库受账号业务影响")

    def test_versioned_items_and_restart(self):
        with self.service():
            self.assert_views([])
            base = "/stations/S1/standards/plans"
            plans = self.request("operator", base + "?enabled=true")["items"]
            archived = []
            kinds = set()
            for row in plans:
                plan = self.request("operator", base + "/" + row["id"])
                task = self.workflow(dict(planId=plan["id"], planVersion=plan["version"],
                                          plannedDate="2026-12-18"))
                expected = [dict(item, standardId=s["id"], standardVersion=s["version"],
                                 standardName=s["name"])
                            for s in plan["standards"] for item in s["items"]]
                items = task["inspectionItems"]
                self.assertEqual([{k: v for k, v in i.items() if k != "id"} for i in items], expected)
                kinds.update(i["inputType"] for i in items)
                archived.append(task)
            self.assertEqual(kinds, {"choice", "multiChoice", "number", "text"})
            self.assert_views(archived)
        with self.service():
            self.assert_views(archived)
