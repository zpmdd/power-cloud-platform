"""用虚构数据验证可选预审与工单、执行统计及结果复核的衔接。"""

import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import test_accounts_http
from identity import test_business


ROOT = "/stations/S1/production"
REQUESTS = ROOT + "/requests"
TASKS = ROOT + "/tasks"
OTHER = "/stations/S2/production"
REPORT = "/stations/{}/inspections/execution?year=2026&startMonth=11&endMonth=12&taskType=production"
PLAN_FIELDS = ("planId", "planVersion", "planName", "title", "category", "cycle", "items", "startDate", "endDate")


class ProductionApprovalTest(unittest.TestCase):
    # 复用独立服务进程和临时库。演示角色与本机登录分别走同一套 HTTP 断言。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def proposal(self):
        plan = next(p for p in self.request("operator", ROOT)["plans"] if 11 in p["months"])
        return dict(requestId="demo-approval", planId=plan["id"], planVersion=plan["version"],
                    startDate="2026-11-06", endDate="2026-11-10", note="虚构月度计划送审")

    def revise_plan(self, initial):
        path = ROOT + "/plans/" + initial["planId"]
        body = dict(version=initial["planVersion"], reason="虚构统计范围调整",
                    title="编制年末摘要（虚构）", name="年末资料核对（虚构）",
                    category="资料整理", months=[12], cycle="单次",
                    items=[dict(id="pages", label="页数", type="integer", min=0, max=100)])
        updated = test_accounts_http.AccountServerTest.request(
            self, path.lstrip("/"), headers=self.headers["operator"], method="PUT", body=body)
        self.assertEqual(updated["version"], initial["planVersion"] + 1)
        self.assertIn(updated, self.request("operator", ROOT)["plans"])
        return updated

    def other_station(self):
        return (self.request("manager", OTHER), self.request("manager", OTHER + "/requests"),
                self.request("manager", REPORT.format("S2")))

    def assert_unissued(self, current, baseline):
        self.assertIsNone(current["taskId"])
        self.assertEqual(self.request("reviewer", REQUESTS), [current])
        self.assertEqual(self.request("operator", ROOT)["tasks"], [])
        self.assertEqual(self.request("reviewer", TASKS), [])
        self.assertEqual(self.request("reviewer", REPORT.format("S1")), baseline)

    def assert_workload(self, status, executed, returns):
        group, = self.request("reviewer", REPORT.format("S1"))["groups"]
        self.assertEqual((group["taskType"], group["dateField"]), ("production", "startDate"))
        november, december = group["byMonth"]
        self.assertEqual((november["month"], november["total"], december["month"]), ("2026-11", 0, "2026-12"))
        self.assertEqual(december, dict(group["summary"], month="2026-12"))
        self.assertEqual((december["total"], december["byStatus"][status]), (1, 1))
        self.assertEqual(december["executedCount"], executed)
        self.assertEqual((december["returnCount"], december["returnedTaskCount"]), (returns, returns))

    def revise_and_resubmit(self, initial, baseline):
        path = REQUESTS + "/" + initial["id"] + "/actions"
        latest = self.revise_plan(initial)
        stale = dict(action="approve", version=initial["version"], note="虚构预审通过")
        problem = self.request("reviewer", path, stale, 409)
        self.assertIn("方案", problem["error"])
        self.assertIn("退回", problem["error"])
        self.assert_unissued(initial, baseline)

        reject = dict(action="return", version=initial["version"], note="按最新方案调整月份")
        returned = self.request("reviewer", path, reject)
        self.assertEqual((returned["status"], returned["version"]), ("returned", 2))
        self.assertEqual(returned["history"][:-1], initial["history"])
        self.assertEqual(returned["history"][-1]["note"], reject["note"])
        self.request("reviewer", path, reject, 409)
        resend = dict(action="resubmit", version=returned["version"], note="虚构十二月计划重提",
                      planId=initial["planId"], planVersion=initial["planVersion"],
                      startDate="2026-12-03", endDate="2026-12-18")
        self.request("operator", path, resend, 409)
        self.assert_unissued(returned, baseline)
        resend["planVersion"] = latest["version"]
        self.request("reviewer", path, resend, 403)
        missing = self.request("operator", path, dict(resend, note=""), 400)
        self.assertIn("说明", missing["error"])
        current = self.request("operator", path, resend)
        self.assertEqual((current["id"], current["status"], current["version"]), (initial["id"], "pending", 3))
        self.assertEqual(current["planVersion"], latest["version"])
        self.assertEqual(current["history"][:-1], returned["history"])
        self.assertEqual(current["history"][-1]["note"], resend["note"])
        self.assertEqual((current["startDate"], current["endDate"]), (resend["startDate"], resend["endDate"]))
        self.assertEqual((current["items"], current["title"], current["planName"]),
                         (latest["items"], latest["title"], latest["name"]))
        self.assertEqual(current["note"], resend["note"])
        self.request("reviewer", path, stale, 409)
        self.assert_unissued(current, baseline)
        return current

    def verify_result_review(self, approved, task):
        path = TASKS + "/" + task["id"] + "/actions"
        self.assert_workload("assigned", 0, 0)
        steps = [
            ("operator", "submit", "虚构初报", 0, "submitted", 0),
            ("reviewer", "return", "执行结果需补充页数", None, "returned", 1),
            ("operator", "submit", "虚构补交", 6, "submitted", 1),
            ("reviewer", "archive", "执行结果核对通过", None, "archived", 1),
        ]
        for role, action, note, pages, status, returns in steps:
            body = dict(action=action, version=task["version"], note=note)
            if pages is not None:
                body["itemResults"] = dict(pages=pages)
            task = self.request(role, path, body)
            self.assertEqual(task["status"], status)
            self.assertEqual(self.request("reviewer", REQUESTS + "/" + approved["id"]), approved)
            self.assert_workload(status, 1, returns)
        self.assertEqual((task["version"], task["approvalRequestId"]), (5, approved["id"]))
        self.assertEqual([(h["role"], h["action"], h["note"]) for h in task["history"][1:]],
                         [step[:3] for step in steps])
        self.assertEqual([h["itemResults"] for h in task["history"] if h["action"] == "submit"],
                         [dict(pages=0), dict(pages=6)])
        return task

    def test_changed_plan_return_resubmit_and_separate_result_review(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                other = self.other_station()
                baseline = self.request("reviewer", REPORT.format("S1"))
                self.assertEqual(baseline["groups"][0]["summary"]["total"], 0)
                self.assertEqual(self.request("operator", REQUESTS), [])
                body = self.proposal()
                first = self.request("operator", REQUESTS, body)
                self.assertEqual((first["status"], first["version"]), ("pending", 1))
                self.assertEqual(first["history"][0]["note"], body["note"])
                self.assertEqual(first["planVersion"], body["planVersion"])
                self.assert_unissued(first, baseline)
                current = self.revise_and_resubmit(first, baseline)
                self.assertEqual(self.request("operator", REQUESTS, body), current)
                path = REQUESTS + "/" + first["id"] + "/actions"
                confirm = dict(action="approve", version=current["version"], note="同意修订后的计划")
                approved = self.request("reviewer", path, confirm)
                self.assertEqual((approved["status"], approved["version"]), ("approved", 4))
                self.assertEqual(approved["note"], current["note"])
                self.assertEqual(approved["history"][:-1], current["history"])
                self.assertEqual([
                    (e["version"], e["role"], e["action"], e["status"], e["taskId"])
                    for e in approved["history"]
                ], [
                    (1, "operator", "submit", "pending", None),
                    (2, "reviewer", "return", "returned", None),
                    (3, "operator", "resubmit", "pending", None),
                    (4, "reviewer", "approve", "approved", approved["taskId"]),
                ])
                for event, source in zip(approved["history"], [first, first, current, current]):
                    for field in PLAN_FIELDS:
                        self.assertEqual(event[field], source[field])
                self.assertEqual(approved["history"][-1]["note"], confirm["note"])
                task, = self.request("operator", TASKS)
                self.assertEqual((task["id"], task["approvalRequestId"]), (approved["taskId"], first["id"]))
                for field in PLAN_FIELDS:
                    self.assertEqual(task[field], current[field])
                done = self.verify_result_review(approved, task)
                self.assertEqual(self.request("reviewer", path, confirm), approved)
                self.assertEqual(self.request("operator", TASKS), [done])
                self.assertEqual(self.other_station(), other)

    def double_click(self, role, path, body):
        ready = Barrier(2, timeout=5)

        def post():
            ready.wait()
            return self.request(role, path, body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            calls = [pool.submit(post) for _ in range(2)]
            first, second = [call.result() for call in calls]
        self.assertEqual(first, second)
        return first

    def test_duplicate_clicks_and_restart_keep_one_request_and_one_task(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                with self.service(demo=demo):
                    other = self.other_station()
                    baseline = self.request("reviewer", REPORT.format("S1"))
                    body = self.proposal()
                    self.request("operator", OTHER + "/requests", status=403)
                    self.request("reviewer", REQUESTS, body, 403)
                    self.request("manager", OTHER + "/requests", body, 403)
                    if not demo:
                        self.request("manager", REQUESTS, status=403)
                    pending = self.double_click("operator", REQUESTS, body)
                    self.assertEqual(pending["requestId"], body["requestId"])
                    self.request("operator", REQUESTS, dict(body, note="另一份虚构说明"), 409)
                    self.assert_unissued(pending, baseline)
                    path = REQUESTS + "/" + pending["id"] + "/actions"
                    decision = dict(action="approve", version=pending["version"], note="同意执行虚构计划")
                    self.request("operator", path, decision, 403)
                    approved = self.double_click("reviewer", path, decision)
                    self.assertEqual((approved["status"], approved["version"]), ("approved", 2))
                    self.assertEqual([h["action"] for h in approved["history"]], ["submit", "approve"])
                    self.assertEqual(approved["history"][:-1], pending["history"])
                    task, = self.request("operator", TASKS)
                    self.assertEqual((task["status"], task["version"]), ("assigned", 1))
                    self.assertEqual((task["id"], task["approvalRequestId"]), (approved["taskId"], pending["id"]))
                    self.assertEqual(task["history"][0]["approvalRequestId"], approved["id"])
                    self.request("manager", OTHER + "/requests/" + pending["id"], status=404)
                    self.request("manager", OTHER + "/tasks/" + task["id"], status=404)
                    report = self.request("reviewer", REPORT.format("S1"))
                    self.assertEqual([row["total"] for row in report["groups"][0]["byMonth"]], [1, 0])

                with self.service(demo=demo):
                    # 原样重试返回同一结果。另一审批意见或已处理状态上的新决定不得覆盖它。
                    self.assertEqual(self.request("operator", REQUESTS, body), approved)
                    self.assertEqual(self.request("reviewer", path, decision), approved)
                    for changed in (dict(decision, note="另一条审核意见"),
                                    dict(decision, version=approved["version"]),
                                    dict(decision, version=approved["version"], action="return")):
                        self.request("reviewer", path, changed, 409)
                    self.assertEqual(self.request("reviewer", REQUESTS), [approved])
                    self.assertEqual(self.request("operator", ROOT)["tasks"], [task])
                    self.assertEqual(self.request("reviewer", TASKS + "/" + task["id"]), task)
                    self.assertEqual(self.request("reviewer", REPORT.format("S1")), report)
                    self.assertEqual(self.other_station(), other)


if __name__ == "__main__":
    unittest.main()
