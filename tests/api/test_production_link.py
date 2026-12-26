"""用虚构数据在独立 HTTP 服务联验生产方案、工单、复核和按月统计。"""
import csv
import io
import sqlite3
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import test_accounts_http
from domain import _snapshot_digest
from identity import test_business


ROOT = "/stations/S1/production"
OTHER = "/stations/S2/production"
PLANS = ROOT + "/plans"
TASKS = ROOT + "/tasks"
DISPATCH = ROOT + "/dispatch"
REVIEW = ROOT + "/review"
REQUESTS = ROOT + "/requests"
WITH_PLAN = REQUESTS + "/with-plan"
BATCH_APPROVAL = REQUESTS + "/review"
REPORT = "/stations/S1/inspections/execution"
PERIOD = "?year=2026&startMonth=11&endMonth=12&taskType=production"


def template(name="月度核对（虚构）"):
    return dict(name=name, title="清点资料（虚构）", category="资料整理", cycle="逐月",
                months=[11, 12], items=[
                    dict(id="memo", label="说明", type="text"),
                    dict(id="count", label="份数", type="integer", min=0, max=30),
                    dict(id="state", label="进度", type="choice", options=["待核对", "已核对"]),
                ])


def order(plan, end="2026-11-26"):
    return dict(planId=plan["id"], planVersion=plan["version"],
                startDate="2026-11-25", endDate=end)


def new_request():
    return dict(project="示例一部（虚构）", requestId="sample-plan-approval",
                plan=dict(template(), description="虚构首次方案"), note="请预审虚构清单",
                startDate="2026-12-31", endDate="2027-01-02")


def review(action, *tasks):
    return dict(action=action, note="请更正份数" if action == "return" else "核对通过",
                items=[dict(id=row["id"], version=row["version"]) for row in tasks])


class ProductionLinkTest(unittest.TestCase):
    # 共用登录及独立进程夹具。每种模式各有临时数据库，重启后仍从该库回读。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service

    def request(self, role, path, body=None, status=200, *, method=None):
        data = test_accounts_http.AccountServerTest.request(
            self, path.lstrip("/"), headers=self.headers[role] if role else {},
            method=method or ("POST" if body is not None else "GET"), body=body, status=status)
        if status >= 400:
            self.assertTrue(isinstance(data.get("error"), str) and data["error"].strip())
        return data

    def revise(self, plan):
        path = PLANS + "/" + plan["id"]
        body = dict(template("月度摘要（虚构）"), version=plan["version"], reason="改填摘要",
                    title="编制摘要（虚构）", category="汇总", items=[
                        dict(id="summary", label="摘要", type="text")])
        self.request("reviewer", path, body, 403, method="PUT")
        revised = self.request("operator", path, body, method="PUT")
        self.request("operator", path, body, 409, method="PUT")
        self.assertEqual(revised["version"], plan["version"] + 1)
        self.assertIn(revised, self.request("operator", ROOT)["plans"])
        # 版本快照保留空说明。旧列表与详情仍省略未填写的可选字段。
        self.assertEqual(revised["description"], "")
        legacy = {k: v for k, v in revised.items() if k not in {"version", "description"}}
        self.assertEqual(self.request("reviewer", path), legacy)
        self.assertIn(legacy, self.request("operator", PLANS))
        history = self.request("reviewer", path + "/history")
        self.assertEqual([e["plan"] for e in history], [plan, revised])
        self.assertEqual(history[-1]["reason"], body["reason"])
        return revised

    def assert_tasks(self, *tasks):
        self.assertCountEqual(self.request("reviewer", TASKS + "?year=2026"), tasks)
        self.assertCountEqual(self.request("operator", ROOT)["tasks"], tasks)
        for task in tasks:
            self.assertEqual(self.request("reviewer", TASKS + "/" + task["id"]), task)

    def concurrent_retry(self, role, path, body):
        start = Barrier(2, timeout=5)

        def post():
            start.wait()
            return self.request(role, path, body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            calls = [pool.submit(post) for _ in range(2)]
            issued, retry = [f.result() for f in calls]
        self.assertEqual(issued, retry)
        return issued

    def prepare_approval_batch(self):
        root = self.request("reviewer", ROOT)
        self.assertIs(root["batchApproval"], True)
        rows = [self.request("operator", REQUESTS,
                             dict(order(plan), requestId="example-" + plan["id"], note="虚构申请"))
                for plan in root["plans"]]
        self.assertEqual(len(rows), 2)
        return rows, dict(review("approve", *rows), requestId="example-batch")

    def test_batch_preapproval_replay_is_read_only_with_two_distinct_issued_tasks(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                rows, body = self.prepare_approval_batch()
                other = self.request("manager", OTHER)
                receipt = BATCH_APPROVAL + "/" + body["requestId"]
                self.request("reviewer", receipt, status=404)
                for role in ("operator", "manager"):
                    self.request(role, BATCH_APPROVAL, body, 403)
                    self.request(role, receipt, status=403)
                self.request("reviewer", OTHER + "/requests/review", body, 403)
                self.request("reviewer", OTHER + "/requests/review/" + body["requestId"], status=403)
                accepted = self.concurrent_retry("reviewer", BATCH_APPROVAL, body)
                self.assertEqual(accepted["stationId"], "S1")
                self.assertEqual(accepted["requestId"], body["requestId"])
                self.assertEqual([r["id"] for r in accepted["requests"]], [r["id"] for r in rows])
                self.assertEqual(self.request("reviewer", receipt), accepted)
                self.assertEqual(self.request("reviewer", REQUESTS), accepted["requests"][::-1])
                tasks = self.request("operator", TASKS)
                self.assertEqual(len({t["id"] for t in tasks}), 2)
                expected = [("request", "提请执行前预审", r["id"], 1) for r in rows]
                for row in accepted["requests"]:
                    task = self.request("operator", TASKS + "/" + row["taskId"])
                    self.assertEqual(task["approvalRequestId"], row["id"])
                    self.assertEqual(task["status"], "assigned")
                    self.assertEqual(task["items"], row["items"])
                    self.assertEqual(task["project"], row["project"])
                    expected.extend([("request", "预审通过", row["id"], 2),
                                     ("production", "预审通过后下达", row["taskId"], 1)])
                self.assertEqual(self.request("manager", OTHER), other)
                self.request("reviewer", BATCH_APPROVAL, dict(body, note="其他内容"), 409)
            with self.subTest(restart=demo), self.service(demo=demo):
                self.assertEqual(self.request("reviewer", receipt), accepted)
                self.assertEqual(self.request("reviewer", BATCH_APPROVAL, body), accepted)
                self.assertEqual(self.request("operator", TASKS), tasks)
                with closing(sqlite3.connect(self.demo if demo else self.business)) as db:
                    events = db.execute("""SELECT resource,action,subjectId,version,actorId
                                           FROM activity_records ORDER BY id""").fetchall()
                    self.assertEqual([e[:-1] for e in events], expected)
                    self.assertEqual(len({e[-1] for e in events[2:]}), 1)
                    self.assertEqual(len({e[-1] for e in events}), 1 if demo else 2)
                    self.assertEqual(db.execute("SELECT COUNT(*) FROM production_approval_batches").fetchone()[0], 1)
                    self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())

    def test_batch_preapproval_rolls_back_after_last_activity_failure_and_can_return_both(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                rows, body = self.prepare_approval_batch()
                path = self.demo if demo else self.business
                with closing(sqlite3.connect(path)) as db, db:
                    db.execute("""CREATE TRIGGER stop_second_approval BEFORE INSERT ON activity_records
                                  WHEN NEW.action='预审通过后下达' AND EXISTS (
                                      SELECT 1 FROM activity_records WHERE action=NEW.action)
                                  BEGIN SELECT RAISE(ABORT, '虚构写入中断'); END""")
                self.request("reviewer", BATCH_APPROVAL, body, 503)
                self.assertEqual(self.request("operator", REQUESTS), rows[::-1])
                self.assertEqual(self.request("operator", TASKS), [])
                self.request("reviewer", BATCH_APPROVAL + "/" + body["requestId"], status=404)
                with closing(sqlite3.connect(path)) as db, db:
                    self.assertEqual(db.execute("SELECT count(*) FROM activity_records").fetchone()[0], 2)
                    self.assertEqual(db.execute("SELECT count(*) FROM production_approval_batches").fetchone()[0], 0)
                    db.execute("DROP TRIGGER stop_second_approval")
                send_back = dict(body, action="return", note="虚构说明待补正")
                self.request("reviewer", BATCH_APPROVAL, dict(send_back, note=" "), 400)
                sent = self.concurrent_retry("reviewer", BATCH_APPROVAL, send_back)
                self.assertEqual(self.request("reviewer", BATCH_APPROVAL + "/" + body["requestId"]), sent)
                self.assertEqual(self.request("operator", TASKS), [])
                self.assertEqual([r["status"] for r in sent["requests"]], ["returned", "returned"])
                with closing(sqlite3.connect(path)) as db:
                    events = db.execute("""SELECT subjectId,version FROM activity_records
                                           WHERE action='退回预审申请' ORDER BY id""").fetchall()
                    self.assertEqual(events, [(row["id"], 2) for row in rows])

    def test_manual_request_retries_and_approval_create_one_order_even_after_restart(self):
        for demo in (True, False):
            body = new_request()
            path = self.demo if demo else self.business
            with self.subTest(demo=demo), self.service(demo=demo):
                start = self.request("operator", ROOT)
                other = self.request("manager", OTHER)
                self.assertIs(start["newPlanApproval"], True)
                self.request("reviewer", WITH_PLAN, body, 403)
                self.request("manager", WITH_PLAN, body, 403)
                self.request("operator", OTHER + "/requests/with-plan", body, 403)
                self.request("operator", WITH_PLAN, dict(body, project="示例二部（虚构）"), 400)
                self.assertEqual(self.request("operator", ROOT), start)
                saved = self.concurrent_retry("operator", WITH_PLAN, body)
                plan, pending = saved["plan"], saved["request"]
                self.assertIn(plan, self.request("reviewer", ROOT)["plans"])
                self.assertEqual(self.request("reviewer", REQUESTS), [pending])
                self.assertIs(pending["history"][0]["createdPlan"], True)
                self.assertEqual(pending["status"], "pending")
                self.assert_tasks()
                self.request("operator", WITH_PLAN, dict(body, requestId="different"), 409)
                self.request("operator", WITH_PLAN, dict(body, note="变更说明"), 409)
                actions = REQUESTS + "/" + pending["id"] + "/actions"
                approval = dict(action="approve", note="虚构复核", version=1)
                approved = self.concurrent_retry("reviewer", actions, approval)
                task = self.request("operator", TASKS + "/" + approved["taskId"])
                self.assertEqual((task["approvalRequestId"], task["planId"]), (pending["id"], plan["id"]))
                self.assertEqual(task["items"], plan["items"])
                self.assertEqual(task["endDate"], body["endDate"])
                self.assert_tasks(task)
                self.assertEqual(self.request("manager", OTHER), other)
            with self.subTest(restart=demo), self.service(demo=demo):
                self.assertEqual(self.request("operator", WITH_PLAN, body), dict(plan=plan, request=approved))
                self.assertEqual(self.request("reviewer", REQUESTS), [approved])
                self.assert_tasks(task)
                with closing(sqlite3.connect(path)) as db:
                    rows = db.execute("""SELECT resource,action,subjectId,version,role,actorId
                                         FROM activity_records ORDER BY id""").fetchall()
                self.assertEqual([row[:-1] for row in rows], [
                    ("production", "新增生产方案", plan["id"], 1, "operator"),
                    ("request", "提请执行前预审", pending["id"], 1, "operator"),
                    ("request", "预审通过", pending["id"], 2, "reviewer"),
                    ("production", "预审通过后下达", task["id"], 1, "reviewer"),
                ])
                self.assertEqual(rows[0][-1], rows[1][-1])
                self.assertEqual(rows[2][-1], rows[3][-1])
                if demo:
                    self.assertTrue(all(row[-1] is None for row in rows))
                else:
                    self.assertTrue(all(row[-1] for row in rows))
                    self.assertNotEqual(rows[0][-1], rows[2][-1])

    def test_manual_request_rolls_back_the_plan_revision_and_first_log_when_second_log_fails(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                path = self.demo if demo else self.business
                start = self.request("operator", ROOT)
                with closing(sqlite3.connect(path)) as db, db:
                    count = db.execute("SELECT count(*) FROM production_plan_revisions").fetchone()
                    db.execute("""CREATE TRIGGER stop_approval_log BEFORE INSERT ON activity_records
                                  WHEN NEW.resource='request' BEGIN SELECT RAISE(ABORT, '虚构写入中断'); END""")
                self.request("operator", WITH_PLAN, new_request(), 503)
                self.assertEqual(self.request("operator", ROOT), start)
                self.assertEqual(self.request("reviewer", REQUESTS), [])
                with closing(sqlite3.connect(path)) as db, db:
                    self.assertEqual(db.execute("SELECT count(*) FROM production_plan_revisions").fetchone(), count)
                    self.assertEqual(db.execute("SELECT count(*) FROM activity_records").fetchone()[0], 0)
                    self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())
                    db.execute("DROP TRIGGER stop_approval_log")
                saved = self.request("operator", WITH_PLAN, new_request())
                self.assertEqual(self.request("reviewer", REQUESTS), [saved["request"]])

    def test_retry_and_stale_batch_confirmation(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                self.assert_tasks()
                other = self.request("manager", OTHER)
                self.request("operator", OTHER, status=403)
                if not demo:
                    self.request("manager", ROOT, status=403)
                plan = self.request("operator", PLANS, template())
                second = self.request("operator", PLANS, template("另一方案（虚构）"))
                body = dict(order(plan), requestId="direct")
                self.request("reviewer", TASKS, body, 403)
                self.request("manager", OTHER + "/tasks", body, 403)
                issued = self.concurrent_retry("operator", TASKS, body)
                self.assertEqual((issued["version"], issued["status"]), (1, "assigned"))
                self.request("manager", OTHER + "/tasks/" + issued["id"], status=404)
                self.request("operator", TASKS, dict(body, endDate="2026-11-27"), 409)
                self.request("operator", DISPATCH,
                             dict(items=[order(plan)], preview=False, requestId="direct"), 409)
                self.assert_tasks(issued)

                batch = dict(items=[order(second), order(plan)], preview=True, requestId="batch")
                preview = self.request("operator", DISPATCH, batch)["tasks"]
                self.assertEqual([(t["planId"], t["version"], t["history"]) for t in preview],
                                 [(second["id"], 0, []), (plan["id"], 0, [])])
                self.assert_tasks(issued)
                revised = self.revise(plan)
                stale = self.request("operator", DISPATCH, dict(batch, preview=False), 409)
                self.assertIn("第 2 项", stale["error"])
                self.request("operator", TASKS, dict(body, requestId="outdated"), 409)
                self.assertEqual(self.request("operator", TASKS, body), issued)
                self.assert_tasks(issued)

                confirmed = dict(batch, items=[order(second), order(revised)], preview=False)
                a, b = self.request("operator", DISPATCH, confirmed)["tasks"]
                self.assertEqual([a["planId"], b["planId"]], [second["id"], revised["id"]])
                self.assertEqual((b["items"], b["planVersion"]), (revised["items"], 2))
                # 历史客户端仍可不传方案版本和请求号，同日另派保留独立工单。
                old_body = dict(planId=revised["id"], startDate=b["startDate"], endDate=b["endDate"])
                legacy = self.request("operator", TASKS, old_body)
                self.assertNotEqual(legacy["id"], b["id"])
                self.assertEqual(legacy["items"], b["items"])
                self.assert_tasks(issued, a, b, legacy)
                self.assertEqual(self.request("manager", OTHER), other)

    def submit(self, task, results, status=200):
        body = dict(action="submit", version=task["version"], itemResults=results, note="核对记录")
        path = TASKS + "/" + task["id"] + "/actions"
        response = self.request("operator", path, body, status)
        if status == 200:
            self.assertEqual((response["version"], response["status"]), (task["version"] + 1, "submitted"))
            self.assertEqual(response["itemResults"], results)
            self.assertEqual(response["history"][:-1], task["history"])
            self.assertEqual(response["history"][-1]["itemResults"], results)
        return response

    def archive(self, *submitted):
        batch = review("archive", *submitted)
        archived = self.request("reviewer", REVIEW, batch)["tasks"]
        self.assertEqual(len(archived), len(submitted))
        for before, after in zip(submitted, archived):
            event = after["history"][-1]
            self.assertEqual((event["action"], event["role"], event["note"]),
                             ("archive", "reviewer", batch["note"]))
            raw = before.copy()
            revision = raw.pop("taskRevision")
            self.assertEqual(revision, _snapshot_digest(raw))
            self.assertEqual(after, dict(raw, status="archived", version=before["version"] + 1,
                                         history=[*before["history"], event]))
        return archived

    def report(self):
        report = self.request("reviewer", REPORT + PERIOD)
        group, = report["groups"]
        self.assertEqual((group["taskType"], group["dateField"]), ("production", "startDate"))
        self.assertEqual([m["month"] for m in group["byMonth"]], ["2026-11", "2026-12"])
        return report["snapshot"], group

    def export(self, snapshot, status=200):
        path = REPORT + "/export" + PERIOD + "&snapshot=" + snapshot
        data = self.request("reviewer", path, status=status)
        if status == 200:
            return list(csv.reader(io.StringIO(data)))[1:]

    def reschedule(self, task):
        path = TASKS + "/" + task["id"]
        dates = dict(startDate="2026-12-03", endDate="2026-12-05")
        change = dict(dates, version=task["version"], reason="延至次月核对")
        self.request("reviewer", path, change, 403, method="PUT")
        moved = self.request("operator", path, change, method="PUT")
        self.request("operator", path, change, 409, method="PUT")
        self.assertEqual((moved["version"], moved["status"]), (2, "assigned"))
        event = moved["history"][-1]
        self.assertEqual((event["action"], event["note"]), ("reschedule", change["reason"]))
        self.assertEqual(event["before"], {k: task[k] for k in dates})
        self.assertEqual(event["after"], dates)
        self.assertEqual(self.request("reviewer", TASKS + "?month=2026-12"), [moved])
        return moved

    def rejected_reviews(self, first, second, pending):
        # 第二行分别为状态不符、过期版本、重复、查无此单。第一行始终可审。
        saved = self.report()
        self.request("operator", REVIEW, review("archive", first, second), 403)
        for row, status in [(pending, 409), (dict(second, version=1), 409),
                            (first, 400), (dict(second, id="missing"), 404)]:
            failure = self.request("reviewer", REVIEW, review("archive", first, row), status)
            self.assertIn("第 2 项", failure["error"])
            self.assert_tasks(first, second, pending)
            self.assertEqual(self.report(), saved)

    def test_same_title_return_resubmit_archive_and_monthly_export(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                with self.service(demo=demo):
                    inspection = self.request("operator", "/stations/S1/tasks")
                    plan = self.request("operator", PLANS, template())
                    direct = dict(order(plan), requestId="single")
                    batch = dict(preview=False, requestId="pair",
                                 items=[order(plan), order(plan, "2026-12-01")])
                    a = self.request("operator", TASKS, direct)
                    b, c = self.request("operator", DISPATCH, batch)["tasks"]
                    self.assertEqual(len({a["id"], b["id"], c["id"]}), 3)
                    self.assertEqual(self.request("operator", DISPATCH, batch), dict(tasks=[b, c]))
                    self.assert_tasks(a, b, c)
                    original, group = self.report()
                    nov, dec = group["byMonth"]
                    self.assertEqual((nov["total"], dec["total"]), (3, 0))
                    self.assertIsNone(dec["archiveRate"])
                    self.assertIsNone(dec["executionRate"])

                    moved = self.reschedule(c)
                    self.export(original, 409)
                    self.revise(plan)
                    self.assert_tasks(a, b, moved)
                    query = urlencode(dict(q=plan["title"], planId=plan["id"], month="2026-11"))
                    self.assertCountEqual(self.request("operator", TASKS + "?" + query), [a, b])
                    initial = dict(memo="初报", count=0, state="待核对")
                    fixed = dict(memo="补充资料", count=4, state="已核对")
                    self.submit(a, {"summary": "改版后字段"}, 400)
                    self.submit(a, dict(initial, count=True), 400)
                    first = self.submit(a, initial)
                    second = self.submit(b, dict(fixed, count=2, memo="第二份"))
                    self.rejected_reviews(first, second, moved)
                    returned, = self.request("reviewer", REVIEW, review("return", first))["tasks"]
                    self.assertEqual((returned["status"], returned["itemResults"]), ("returned", initial))
                    self.assert_tasks(returned, second, moved)
                    snapshot, group = self.report()
                    summary = group["summary"]
                    self.assertEqual(summary["byStatus"], dict(assigned=1, submitted=1, returned=1, archived=0))
                    self.assertEqual((summary["executedCount"], summary["inProgressCount"],
                                      summary["executionRate"]), (2, 2, 66.67))
                    self.submit(first, fixed, 409)
                    self.submit(returned, dict(fixed, state="不在选项内"), 400)
                    self.assert_tasks(returned, second, moved)

                    resubmitted = self.submit(returned, fixed)
                    third = self.submit(moved, dict(fixed, count=30, memo="跨月资料"))
                    done_b, done_a = self.archive(second, resubmitted)
                    self.request("reviewer", REVIEW, review("archive", second, resubmitted), 409)
                    self.assert_tasks(done_a, done_b, third)
                    self.export(snapshot, 409)
                    partial, group = self.report()
                    self.assertEqual(group["summary"]["archiveRate"], 66.67)
                    self.assertEqual(self.export(partial), [
                        ["S1", "2026-11 至 2026-12", "生产", "计划开始月", *row] for row in [
                            ["2026-11", "2", "0", "0", "2", "2", "100.00%", "100.00%", "0", "1"],
                            ["2026-12", "1", "0", "1", "0", "1", "100.00%", "0.00%", "0", "0"],
                            ["合计", "3", "0", "1", "2", "3", "100.00%", "66.67%", "0", "1"],
                        ]])
                    done_c, = self.archive(third)
                    self.assertEqual([t["version"] for t in (done_a, done_b, done_c)], [5, 3, 4])
                    self.assertEqual([e["action"] for e in done_a["history"]],
                                     ["assign", "submit", "return", "submit", "archive"])
                    self.assertEqual([e["itemResults"] for e in done_a["history"] if e["action"] == "submit"],
                                     [initial, fixed])
                    self.assertEqual(done_a["history"][2]["note"], "请更正份数")
                    self.submit(done_a, initial, 409)
                    final, group = self.report()
                    self.assertEqual(group["summary"], dict(
                        total=3, byStatus=dict(assigned=0, returned=0, submitted=0, archived=3),
                        executedCount=3, inProgressCount=0, returnCount=1, returnedTaskCount=1,
                        executionRate=100, archiveRate=100))

                with self.service(demo=demo):
                    # 重试返回下达回执。按完整编号查询则应读到归档后的版本及各自填报。
                    self.assertEqual(self.request("operator", TASKS, direct), a)
                    self.assertEqual(self.request("operator", DISPATCH, batch), dict(tasks=[b, c]))
                    self.assert_tasks(done_a, done_b, done_c)
                    self.assertEqual(self.report(), (final, group))
                    self.assertEqual(self.request("operator", "/stations/S1/tasks"), inspection)

    def test_optional_preapproval_only_counts_the_resulting_task(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                self.assertEqual(self.request("reviewer", REQUESTS), [])
                empty = self.report()
                self.assertEqual(empty[1]["summary"]["total"], 0)
                plan = self.request("operator", PLANS, template())
                proposal = dict(order(plan), note="按初版核对", requestId="optional")
                self.request("reviewer", REQUESTS, proposal, 403)
                pending = self.request("operator", REQUESTS, proposal)
                self.assertEqual((pending["status"], pending["version"], pending["taskId"]),
                                 ("pending", 1, None))
                self.assertEqual(self.request("operator", REQUESTS, proposal), pending)
                self.request("operator", REQUESTS, dict(proposal, note="其他计划"), 409)
                path = REQUESTS + "/" + pending["id"]
                self.request("manager", OTHER + "/requests/" + pending["id"], status=404)
                actions = path + "/actions"
                approval = dict(action="approve", version=1, note="同意执行")
                self.request("operator", actions, approval, 403)
                revised = self.revise(plan)
                conflict = self.request("reviewer", actions, approval, 409)
                self.assertIn("退回", conflict["error"])
                self.assertEqual(self.request("operator", path), pending)
                self.assert_tasks()
                self.assertEqual(self.report(), empty)

                back = dict(action="return", version=1, note="改填新版摘要")
                self.request("reviewer", actions, dict(back, note=""), 400)
                returned = self.request("reviewer", actions, back)
                self.assertEqual((returned["status"], returned["version"]), ("returned", 2))
                resend = dict(order(revised), action="resubmit", version=2,
                              startDate="2026-12-01", endDate="2026-12-02", note="改为次月汇总")
                updated = self.request("operator", actions, resend)
                self.assertEqual((updated["status"], updated["version"]), ("pending", 3))
                self.request("reviewer", actions, approval, 409)
                self.assert_tasks()
                self.assertEqual(self.report(), empty)

                # 再提一份相同计划，只批准原申请。另一份应始终待审且不计入执行统计。
                another = dict(order(revised), startDate=resend["startDate"], endDate=resend["endDate"],
                               note="另一次申请", requestId="separate")
                waiting = self.request("operator", REQUESTS, another)
                self.assertNotEqual(waiting["id"], pending["id"])
                approval["version"] = updated["version"]
                approved = self.concurrent_retry("reviewer", actions, approval)
                self.assertEqual((approved["status"], approved["version"]), ("approved", 4))
                self.assertEqual(approved["taskId"], approved["history"][-1]["taskId"])
                self.assertEqual([(e["action"], e["planVersion"], e["note"]) for e in approved["history"]],
                                 [("submit", 1, proposal["note"]), ("return", 1, back["note"]),
                                  ("resubmit", 2, resend["note"]), ("approve", 2, approval["note"])])
                task = self.request("operator", TASKS + "/" + approved["taskId"])
                self.assertEqual((task["approvalRequestId"], task["status"]), (pending["id"], "assigned"))
                self.assertEqual((task["items"], task["startDate"]), (revised["items"], resend["startDate"]))
                self.assert_tasks(task)
                _, group = self.report()
                self.assertEqual([m["total"] for m in group["byMonth"]], [0, 1])
                self.assertEqual(group["summary"]["executedCount"], 0)
                submitted = self.submit(task, dict(summary="次月摘要（虚构）"))
                done, = self.archive(submitted)
                self.assertEqual(self.request("operator", REQUESTS, proposal), approved)
                self.assertEqual(self.request("reviewer", actions, approval), approved)
                self.assertEqual(self.request("reviewer", REQUESTS), [waiting, approved])
                self.assert_tasks(done)
                _, group = self.report()
                self.assertEqual((group["summary"]["total"], group["summary"]["byStatus"]["archived"]),
                                 (1, 1))


if __name__ == "__main__":
    unittest.main(verbosity=2)
