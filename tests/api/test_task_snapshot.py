"""用虚构工单核对跨版本派发、批审和重启后的巡检计划快照。"""
import secrets
import sys
import unittest
from collections import Counter
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import database
import domain
import test_accounts_http
from identity import create_account, test_business

if __package__:
    from .test_batch_inspection_link import DAYS, expected_task, review, task_record, worksheet
else:
    from test_batch_inspection_link import DAYS, expected_task, review, task_record, worksheet


BASE = "/stations/S1/"
PLAN = BASE + "standards/plans/S1-P1"
TASKS = BASE + "tasks"
IMPORT = TASKS + "/import"
REVIEW = TASKS + "/review"
INSPECTIONS = BASE + "inspections"


def snapshot(task):
    # 旧单可能只有部分字段，缺失也必须原样保留。
    keys = ("id", "stationId", "title", "planId", "planVersion", "plannedDate",
            "workPlan", "cycle", "inspectionItems")
    return {key: task[key] for key in keys if key in task}


class TaskSnapshotTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def read(self, path):
        return self.request("reviewer", path)

    def change_plan(self, plan, **changes):
        fields = ("version", "bindings", "enabled", "workPlan", "cycle")
        body = {key: plan[key] for key in fields}
        body.update(reason="虚构方案修订", **changes)
        saved = test_accounts_http.AccountServerTest.request(
            self, PLAN.lstrip("/"), method="PUT", headers=self.headers["operator"], body=body)
        current = self.read(PLAN)
        self.assertEqual(current["version"], plan["version"] + 1)
        for key in fields:
            self.assertEqual(current[key], saved[key])
            if key != "version":
                self.assertEqual(current[key], body[key])
        return current

    def footprint(self):
        return [self.request(self.reader, path) for path in (
            TASKS, INSPECTIONS + "/report", PLAN + "/impact", BASE + "activity?resource=task")]

    def dispatch_pair(self, plan):
        # 两版使用相同的跨年计划日期，不能用日期或方案名称替代任务编号。
        preview = dict(preview=True, csv=worksheet([plan]))
        before = self.footprint()
        self.request("reviewer", IMPORT, preview, 403)
        self.request("operator", "/stations/S2/tasks/import", preview, 403)
        checked = self.request("operator", IMPORT, preview)
        self.assertEqual((checked["valid"], checked["invalid"]), (1, 0))
        self.assertTrue(checked["previewId"])
        self.assertNotIn("tasks", checked)
        row, = checked["rows"]
        self.assertEqual(row["planVersion"], plan["version"])
        self.assertEqual(row["itemCount"], sum(len(s["items"]) for s in plan["standards"]))
        self.assertEqual(self.footprint(), before)
        confirm = dict(preview, preview=False, previewId=checked["previewId"],
                       requestId=f"demo-plan-{plan['version']}")
        imported, = self.request("operator", IMPORT, confirm)["tasks"]
        body = dict(planId=plan["id"], planVersion=plan["version"], plannedDate=DAYS[1])
        direct = self.request("operator", TASKS, body)
        self.assertNotEqual(direct["id"], imported["id"])
        self.assertEqual(direct["inspectionItems"], imported["inspectionItems"])
        expected = [dict(item, standardId=s["id"], standardName=s["name"], standardVersion=s["version"],
                         inspectionType=s["inspectionType"], deviceType=s["deviceType"])
                    for s in plan["standards"] for item in s["items"]]
        for task, day in zip((imported, direct), DAYS):
            self.assertEqual((task["planId"], task["planVersion"], task["plannedDate"]),
                             (plan["id"], plan["version"], day))
            self.assertEqual((task["workPlan"], task["cycle"]), (plan["workPlan"], plan["cycle"]))
            projects = [{k: v for k, v in item.items() if k != "id"} for item in task["inspectionItems"]]
            self.assertEqual(projects, expected)
        return [imported, direct], confirm

    def check_obsolete(self, plan, confirm, imported):
        before = self.footprint()
        # 原号重试只读首次回执，另一次确认必须重新核对方案。
        self.assertEqual(self.request("operator", IMPORT, confirm), {"tasks": [imported]})
        self.request("operator", IMPORT, dict(confirm, requestId=confirm["requestId"] + "-new"), 409)
        rejected = self.request("operator", IMPORT, dict(preview=True, csv=confirm["csv"]))
        self.assertIsNone(rejected["previewId"])
        self.assertTrue(rejected["rows"][0]["errors"])
        body = dict(planId=plan["id"], planVersion=plan["version"])
        self.request("operator", TASKS, body, 409)
        self.assertEqual(self.footprint(), before)

    def submit(self, item):
        revised = item["status"] == "returned"
        body = dict(action="submit", version=item["version"],
                    note="虚构重报" if revised else "虚构初报")
        if "inspectionItems" in item:
            body["answers"] = test_business.answers(item["inspectionItems"], revised)
        saved = self.request("operator", TASKS + "/" + item["id"] + "/actions", body)
        self.assertEqual(snapshot(saved), snapshot(item))
        self.assertEqual(saved["history"][:-1], item["history"])
        self.assertEqual((saved["status"], saved["version"]), ("submitted", item["version"] + 1))
        if "answers" in body:
            self.assertEqual(saved["answers"], body["answers"])
            self.assertEqual(saved["history"][-1]["answers"], body["answers"])
            if revised:
                self.assertNotEqual(saved["answers"], item["answers"])
        else:
            self.assertNotIn("answers", saved)
        return saved

    def batch(self, action, items):
        body = review(action, items)
        self.request("operator", REVIEW, body, 403)
        self.request("reviewer", "/stations/S2/tasks/review", body, 403)
        saved = self.request("reviewer", REVIEW, body)["tasks"]
        self.assertEqual([snapshot(t) for t in saved], [snapshot(t) for t in items])
        for task, old in zip(saved, items):
            self.assertEqual(task["version"], old["version"] + 1)
            self.assertEqual(task["history"][:-1], old["history"])
            self.assertEqual(task["history"][-1]["action"], action)
            self.assertEqual(task.get("answers"), old.get("answers"))
            self.assertEqual(task["result"], old["result"])
        return saved

    def check_views(self, tasks, *, returned, archived):
        self.assertCountEqual(self.read(TASKS), tasks)
        flat = []
        for task in tasks:
            events = task["history"]
            actions = Counter(e["action"] for e in events)
            self.assertEqual(task, expected_task(task))
            detail = dict(task_record(task), assignedAt=events[0]["at"], updatedAt=events[-1]["at"],
                          submitCount=actions["submit"], returnCount=actions["return"])
            path = INSPECTIONS + "/" + task["id"] + "/history"
            self.assertEqual(self.request("operator", path), detail)
            flat.append({k: v for k, v in detail.items() if k != "history"})
        query = "?" + urlencode({"planId": tasks[0]["planId"]})
        listing = self.read(INSPECTIONS + query)
        report = self.read(INSPECTIONS + "/report" + query)
        self.assertCountEqual(listing["items"], flat)
        self.assertEqual(listing["summary"], report["summary"])
        # 重报不能重复累计已执行任务，两个被退回过的任务各只退回一次。
        n = len(tasks)
        counts = dict(assigned=0, returned=0 if archived else returned,
                      submitted=0 if archived else n - returned, archived=n if archived else 0)
        self.assertEqual(report["summary"], dict(
            total=n, byStatus=counts, executedCount=n, returnedTaskCount=returned,
            returnCount=returned, executionRate=100, archiveRate=100 if archived else 0))
        months = Counter(t["assignedAt"][:7] for t in flat)
        self.assertEqual({m["month"]: m["total"] for m in report["byMonth"]}, dict(months))
        for month, total in months.items():
            plans = self.read(BASE + "standards/plans?month=" + month)["items"]
            plan = next(p for p in plans if p["id"] == "S1-P1")
            self.assertEqual((plan["taskCount"], plan["executedCount"]), (total, total))
        self.assertEqual(self.request("manager", "/stations/S2/tasks"), [])

    def check_versions(self, original, revised, disabled):
        self.assertEqual(self.read(PLAN), disabled)
        for plan, count in ((original, 2), (revised, 2), (disabled, 0)):
            version = str(plan["version"])
            self.assertEqual(self.read(PLAN + "?version=" + version), plan)
            impact = self.read(PLAN + "/impact?version=" + version)
            self.assertEqual(impact["plan"], plan)
            self.assertEqual((impact["taskCount"], impact["versionTaskCount"],
                              impact["unversionedTaskCount"]), (4, count, 0))
        refs = self.read(PLAN + "/impact?version=" + str(revised["version"]))["referenceCounts"]
        self.assertCountEqual(refs, [dict(original["bindings"][0], taskCount=4),
                                     dict(revised["bindings"][0], taskCount=2)])

    def check_planned_filters(self, tasks, disabled):
        # 同日两版计划须能精确区分。未曾派发的停用版不应成为历史工作计划。
        plans = sorted({t["workPlan"] for t in tasks if "workPlan" in t})
        self.assertEqual(self.read(INSPECTIONS)["workPlans"], plans)
        for name in plans + [disabled["workPlan"]]:
            for day in DAYS:
                query = "?" + urlencode(dict(workPlan=name, plannedStartDate=day, plannedEndDate=day))
                listing = self.read(INSPECTIONS + query)
                report = self.read(INSPECTIONS + "/report" + query)
                expected = [t["id"] for t in tasks if t.get("workPlan") == name and t.get("plannedDate") == day]
                self.assertCountEqual([t["id"] for t in listing["items"]], expected)
                self.assertEqual(report["summary"], listing["summary"])
                self.assertEqual(report["summary"]["total"], len(expected))
                self.assertEqual(report["workPlans"], plans)
        # 仅有计划日的旧版逐项单仍按日期命中，旧文字单不按创建日补入。
        query = "?" + urlencode(dict(plannedStartDate=DAYS[0], plannedEndDate=DAYS[1]))
        self.assertCountEqual([t["id"] for t in self.read(INSPECTIONS + query)["items"]],
                              [t["id"] for t in tasks if t.get("plannedDate")])

    def exercise(self, demo):
        with self.service(demo=demo):
            self.reader = "manager"
            if not demo:
                login = self.request(None, "/login", self.observer)
                self.assertEqual((login["role"], login["stations"]), ("manager", ["S1"]))
                self.reader = "observer"
                self.headers[self.reader] = {"Authorization": "Bearer " + login["token"]}
                self.request(self.reader, "/stations/S2/tasks", status=403)
            self.request("reviewer", BASE + "activity?resource=task", status=403)
            original = self.read(PLAN)
            extra = self.read(BASE + "standards/plans/S1-P2")["bindings"]
            self.assertEqual(self.read(TASKS), [])
            self.assertEqual(self.read(INSPECTIONS + "/report")["summary"]["total"], 0)
            for field in ("workPlan", "cycle"):
                body = dict(planId=original["id"], planVersion=original["version"])
                body[field] = "虚构自填"
                self.request("operator", TASKS, body, 400)
            old, confirm_old = self.dispatch_pair(original)
            first = [self.submit(task) for task in old]
            revised = self.change_plan(original, workPlan="虚构季度资料 + 复核 & 存档", cycle="每季",
                                       bindings=extra + original["bindings"])
            self.check_obsolete(original, confirm_old, old[0])
            new, confirm_new = self.dispatch_pair(revised)
            self.assertNotEqual(old[0]["inspectionItems"], new[0]["inspectionItems"])
            second = [self.submit(task) for task in new]
            self.assertCountEqual(self.request(self.reader, TASKS), first + second)
            self.request(self.reader, IMPORT, confirm_old, 403)
            if not demo:
                self.request(None, TASKS, status=401)
                for path in (TASKS, PLAN, INSPECTIONS + "/report"):
                    self.request("manager", path, status=403)
            detail = "/stations/S2/inspections/" + old[0]["id"] + "/history"
            self.request("operator", detail, status=403)
            self.request("manager", detail, status=404)
            # 新版直接派单与旧版导入单一起退回，其他两张继续待审。
            self.request("reviewer", REVIEW, review("return", [second[1], old[0]]), 409)
            self.assertCountEqual(self.read(TASKS), first + second)
            new_return, old_return = self.batch("return", [second[1], first[0]])
            waiting = [old_return, first[1], second[0], new_return]
            disabled = self.change_plan(revised, enabled=False, workPlan="虚构停用配置",
                                        cycle="每年", bindings=extra)
            self.check_obsolete(revised, confirm_new, new[0])
            blocked = dict(planId=disabled["id"], planVersion=disabled["version"])
            self.request("operator", TASKS, blocked, 409)
            self.check_views(waiting, returned=2, archived=False)

        with self.service(demo=demo):
            self.check_versions(original, revised, disabled)
            self.check_views(waiting, returned=2, archived=False)
            path = TASKS + "/" + old_return["id"] + "/actions"
            body = dict(action="submit", note="虚构版本复核", version=old_return["version"])
            self.request("operator", path, dict(body, answers=new_return["answers"]), 400)
            self.request("operator", path, dict(body, version=first[0]["version"],
                                                answers=old_return["answers"]), 409)
            amended = [self.submit(old_return), self.submit(new_return)]
            pending = [second[0], amended[0], first[1], amended[1]]
            self.request("reviewer", REVIEW, review("archive", pending[:-1] + [new_return]), 409)
            self.assertCountEqual(self.read(TASKS), pending)
            done = self.batch("archive", pending)
            self.assertEqual([task["version"] for task in done], [3, 5, 3, 5])
            self.check_views(done, returned=2, archived=True)

        with self.service(demo=demo):
            self.check_versions(original, revised, disabled)
            for confirm, initial in ((confirm_old, old[0]), (confirm_new, new[0])):
                self.assertEqual(self.request("operator", IMPORT, confirm), {"tasks": [initial]})
            self.check_views(done, returned=2, archived=True)
            self.check_planned_filters(done, disabled)

    def test_demo_roles(self):
        self.exercise(demo=True)

    def test_local_accounts(self):
        self.observer = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
        create_account(self.accounts, **self.observer, role="manager", stations=["S1"])
        self.exercise(demo=False)

    def test_before_work_plan_fields(self):
        # 在新建临时库准备带版本和项目、尚未存储工作计划及周期的旧格式任务。
        item = dict(id="S1-STD1:1:1", standardId="S1-STD1", standardVersion=1,
                    standardName="虚构旧资料", target="虚构卡片", name="旧备注",
                    standard="虚构标注", method="文字登记", inputType="text", options=[], example="虚构")
        prior = dict(planVersion=1, plannedDate=DAYS[0], inspectionItems=[item], answers=[])
        with database.session(self.demo, "demo", prepare=True) as db:
            domain.initialize(db)
            old = domain.change_task(db, "S1", None, "operator", dict(planId="S1-P1"), snapshot=prior)
        with self.service(demo=True):
            self.assertNotIn("workPlan", old)
            self.assertNotIn("cycle", old)
            self.assertEqual(self.read(TASKS), [expected_task(old)])
            text = self.request("operator", TASKS, dict(planId="S1-P1"))
            absent = {"plannedDate", "planVersion", "inspectionItems", "workPlan", "cycle"}
            self.assertFalse(absent & text.keys())
            sent = [self.submit(old), self.submit(text)]
            plan = self.read(PLAN)
            disabled = self.change_plan(plan, enabled=False, cycle="每月", workPlan="虚构新配置")
            waiting = self.batch("return", sent)
        with self.service(demo=True):
            self.assertEqual(self.read(PLAN), disabled)
            self.check_views(waiting, returned=2, archived=False)
            done = self.batch("archive", [self.submit(t) for t in waiting])
        with self.service(demo=True):
            self.assertEqual([snapshot(t) for t in done], [snapshot(old), snapshot(text)])
            self.check_views(done, returned=2, archived=True)
            self.check_planned_filters(done, disabled)
            impact = self.read(PLAN + "/impact?version=1")
            self.assertEqual((impact["taskCount"], impact["versionTaskCount"],
                              impact["unversionedTaskCount"]), (2, 1, 1))


if __name__ == "__main__":
    unittest.main()
