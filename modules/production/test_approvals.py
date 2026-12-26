"""虚构生产预审，使用独立 MySQL 库验证审批和原生产工单的关系。"""
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch
from urllib.parse import urlsplit

import database
import testkit
from domain import Problem, _snapshot_digest
from modules import production, sites
from server import route


def proposal(**changes):
    base = dict(planId="S1-PP1", planVersion=1, startDate="2026-11-10", endDate="2026-11-21",
                note="虚构计划预审", requestId="fictional-first")
    return {**base, **changes}


def send(db, path, body=None, role="operator", sid="S1", method=None, stations=None):
    verb = method or ("GET" if body is None else "POST")
    url = urlsplit(f"/api/stations/{sid}/production/" + path)
    return route(db, verb, url, role, body or {}, stations)


def actions(record):
    return "requests/" + record["id"] + "/actions"


def from_blank(**changes):
    plan = dict(name="虚构跨年方案", title="整理虚构清单", category="资料整理", cycle="按年",
                months=[12, 1], items=[dict(id="summary", label="核对结果", type="text")])
    body = dict(requestId="sample-new-plan", project=sites.station_project("S1"), plan=plan,
                startDate="2026-12-31", endDate="2027-01-02", note="虚构跨年申请")
    return {**body, **changes}


class ApprovalTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        production.initialize(self.db)
        self.db.begin_write()

    def call(self, *args, **kwargs):
        return send(self.db, *args, **kwargs)

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertTrue(str(caught.exception).strip())
        return str(caught.exception)

    def pair(self):
        return [self.call("requests", proposal(planId="S1-PP" + str(i), requestId="sample-" + str(i)))
                for i in (1, 2)]

    def test_batch_checks_items_and_rolls_back_earlier_rows_in_caller_transaction(self):
        a, b = self.pair()
        url = "requests/review"
        items = [dict(id=row["id"], version=1) for row in (a, b)]
        body = dict(requestId="batch_approval", action="approve", note="", items=items)
        for role in ("manager", "operator"):
            self.reject(403, url, body, role)
            self.reject(403, url + "/batch_approval", role=role)
        self.reject(403, url, body, "reviewer", sid="S2")
        self.reject(403, url + "/batch_approval", role="reviewer", stations=set())
        self.reject(400, url + "?preview=true", body, "reviewer")
        for key in body:
            self.reject(400, url, {k: v for k, v in body.items() if k != key}, "reviewer")
        for change in (dict(items=[]), dict(items=None), dict(action="resubmit"), dict(action="archive"),
                       dict(requestId=""), dict(requestId="a" * 129), dict(requestId=True), dict(requestId="a b"),
                       dict(note="字" * 1001), dict(note=None), dict(note=" ", action="return"), dict(project="其他")):
            self.reject(400, url, dict(body, **change), "reviewer")
        for code, invalid in ((400, items[0]), (400, None), (400, {}), (400, dict(items[1], taskId="x")),
                              (400, dict(items[1], id=" ")), (400, dict(items[1], version=True)),
                              (400, dict(items[1], version=0)), (409, dict(items[1], version=2)),
                              (404, dict(items[1], id="no-such-application"))):
            message = self.reject(code, url, dict(body, items=[items[0], invalid]), "reviewer")
            self.assertIn("第 2 项", message)
            self.assertEqual(self.call("requests"), [b, a])
            self.assertEqual(self.call("tasks"), [])
            self.reject(404, url + "/batch_approval", role="reviewer")

        # 单笔允许对同一通过结果重试。不同批号不能把这张已通过的申请记作新批次。
        accepted = self.call(actions(b), dict(action="approve", version=1, note=""), "reviewer")
        self.assertIn("第 2 项", self.reject(409, url, body, "reviewer"))
        self.assertEqual(self.call("requests"), [accepted, a])
        self.assertEqual([t["id"] for t in self.call("tasks")], [accepted["taskId"]])
        self.assertFalse(self.db.execute("SELECT 1 FROM production_approval_batches").fetchall())

    def test_batch_with_changed_plan_can_return_resubmit_and_get_frozen_receipt(self):
        a, b = self.pair()
        plan = next(plan for plan in self.call("")["plans"] if plan["id"] == b["planId"])
        update = {k: plan[k] for k in ("name", "title", "category", "cycle", "months", "items", "version")}
        self.call("plans/" + b["planId"], dict(update, name="虚构修订方案", reason="虚构变更"), method="PUT")
        url = "requests/review"
        body = dict(requestId="sample-return", action="approve", note=" 请核对最新方案 ",
                    items=[dict(id=row["id"], version=1) for row in (a, b)])
        self.assertIn("第 2 项", self.reject(409, url, body, "reviewer"))
        self.assertEqual(self.call("tasks"), [])
        self.assertEqual(self.call("requests"), [b, a])
        body["action"] = "return"
        saved = self.call(url, body, "reviewer")
        self.assertEqual(saved["note"], "请核对最新方案")
        self.assertEqual([r["status"] for r in saved["requests"]], ["returned", "returned"])
        self.assertTrue(all(r["taskId"] is None and r["version"] == 2 for r in saved["requests"]))
        self.assertEqual(self.call("tasks"), [])
        latest = []
        for request, version in ((a, 1), (b, 2)):
            revised = self.call(actions(request), dict(action="resubmit", planId=request["planId"],
                                version=2, planVersion=version, startDate="2026-11-15",
                                endDate="2026-11-28", note="虚构新日期"))
            latest.append(dict(id=revised["id"], version=revised["version"]))
        batch = dict(body, action="approve", requestId="sample-approve", note="", items=latest)
        result = self.call(url, batch, "reviewer")
        self.assertEqual([r["version"] for r in result["requests"]], [4, 4])
        self.assertEqual(result["requests"][1]["planName"], "虚构修订方案")
        self.assertEqual(self.call(url, body, "reviewer"), saved)
        self.assertEqual(self.call(url + "/sample-return", role="reviewer"), saved)
        self.assertEqual(self.call(url, batch, "reviewer"), result)
        self.assertEqual(self.call(url + "/sample-approve", role="reviewer"), result)
        for change in (dict(action="return"), dict(note="另一次"), dict(items=latest[::-1]),
                       dict(items=[dict(latest[0], version=True), latest[1]])):
            self.reject(409, url, dict(batch, **change), "reviewer")
        self.assertEqual(len(self.call("tasks")), 2)

    def test_new_plan_text_limits_on_submit_and_retry(self):
        path, body = "requests/with-plan", from_blank()
        value = "𠀀" * 224
        plan = dict(body["plan"], name=value, category=value, cycle=value)

        def reject_overflow():
            before = testkit.contents(self.db)
            for key, label in (("name", "方案名称"), ("category", "任务类别"), ("cycle", "执行周期")):
                invalid = dict(plan, **{key: value + "字"})
                message = self.reject(400, path, dict(body, plan=invalid))
                self.assertIn(label + "最多 224 字", message)
            self.assertEqual(testkit.contents(self.db), before)

        reject_overflow()
        saved = self.call(path, dict(body, plan=dict(plan, name=" " + value + "　")))
        reject_overflow()
        self.assertEqual(self.call(path, dict(body, plan=plan)), saved)
        approved = self.call(actions(saved["request"]), dict(action="approve", version=1, note=""), "reviewer")
        task = self.call("tasks/" + approved["taskId"])
        self.assertEqual((task["planName"], task["category"], task["cycle"]), (value, value, value))

    def test_new_plan_is_reusable_and_replay_uses_the_first_version(self):
        path, body = "requests/with-plan", from_blank()
        before = self.call("")
        self.assertIs(before["newPlanApproval"], True)
        saved = self.call(path, body)
        plan, request = saved["plan"], saved["request"]
        self.assertEqual(plan["months"], [1, 12])
        self.assertEqual(plan["description"], "")
        self.assertEqual(self.call("plans/" + plan["id"] + "/history")[0]["plan"], plan)
        self.assertEqual((request["status"], request["taskId"]), ("pending", None))
        self.assertEqual((request["planId"], request["planVersion"]), (plan["id"], 1))
        self.assertIs(request["history"][0]["createdPlan"], True)
        self.assertEqual(self.call("requests"), [request])
        self.assertEqual(self.call("tasks"), [])
        after = self.call("")
        self.assertNotEqual(after["plansSnapshot"], before["plansSnapshot"])
        self.assertEqual(len(after["plans"]), len(before["plans"]) + 1)
        self.assertIn(plan, after["plans"])
        self.reject(409, "plans/export?snapshot=" + before["plansSnapshot"])
        normalized = dict(body["plan"], months=[1, 12], description=" ", name=" 虚构跨年方案 ")
        self.assertEqual(self.call(path, dict(body, plan=normalized)), saved)
        edit = dict(body["plan"], version=1, name="虚构改名方案", description="新增说明", reason="虚构修订")
        latest = self.call("plans/" + plan["id"], edit, method="PUT")
        self.reject(409, actions(request), dict(action="approve", version=1, note=""), "reviewer")
        self.call(actions(request), dict(action="return", version=1, note="请核对改名"), "reviewer")
        retry = dict(action="resubmit", version=2, planId=latest["id"], planVersion=2,
                     startDate="2027-01-02", endDate="2027-01-03", note="已核实日期")
        self.call(actions(request), retry)
        approved = self.call(actions(request), dict(action="approve", version=3, note=""), "reviewer")
        with patch.object(sites, "station_project", side_effect=AssertionError("重试不读新站名")):
            self.assertEqual(self.call(path, body), dict(plan=plan, request=approved))
        self.assertEqual(approved["history"][0], request["history"][0])
        self.assertEqual(approved["planName"], latest["name"])
        self.assertEqual(approved["planVersion"], 2)
        self.assertEqual(self.call("tasks")[0]["history"][0]["approvalRequestId"], request["id"])
        self.assertEqual(len(self.call("")["plans"]), len(after["plans"]))

    def test_new_plan_failures_leave_no_plan_or_approval_even_inside_a_transaction(self):
        path, body = "requests/with-plan", from_blank()
        before = self.call("")
        for role in ("reviewer", "manager"):
            self.reject(403, path, body, role)
        self.reject(403, path, body, sid="S2")
        self.reject(403, path, body, stations=set())
        self.reject(400, path + "?preview=true", body)
        for key in body:
            self.reject(400, path, {k: v for k, v in body.items() if k != key})
        for invalid in ({"project": sites.station_project("S2")}, {"plan": None}, {"requestId": " "},
                        {"note": " "}, {"startDate": "2026-11-15"}, {"endDate": "2026-01-01"},
                        {"version": 1}, {"planId": "S1-PP1"}, {"startDate": "2026-12-32"}):
            self.reject(400, path, dict(body, **invalid))
        for invalid in ({"id": "S1-PP1"}, {"version": 1}, {"items": []}, {"months": [True]},
                        {"description": "字" * 301}, {"name": ""}, {"items": [{"type": "text"}]}):
            self.reject(400, path, dict(body, plan=dict(body["plan"], **invalid)))
        self.reject(409, path, dict(body, plan=dict(body["plan"], name=before["plans"][0]["name"])))
        self.assertEqual(self.call(""), before)
        self.assertEqual(self.call("requests"), [])
        self.assertFalse(testkit.orphans(self.db))
        self.assertEqual(self.call(path, body)["request"]["version"], 1)

    def test_new_and_existing_plan_requests_cannot_claim_one_another(self):
        path, body = "requests/with-plan", from_blank()
        saved = self.call(path, body)
        request = saved["request"]
        same = {k: request[k] for k in ("project", "planId", "planVersion", "startDate", "endDate",
                                       "note", "requestId")}
        self.reject(409, "requests", same)
        for key, value in (("note", "不同"), ("endDate", "2027-01-03"), ("project", "不同")):
            self.reject(409, path, dict(body, **{key: value}))
        for key, value in (("description", "不同"), ("months", [12]), ("title", "不同")):
            self.reject(409, path, dict(body, plan=dict(body["plan"], **{key: value})))
        regular = self.call("requests", dict(same, requestId="other"))
        self.assertNotIn("createdPlan", regular["history"][0])
        self.reject(409, path, dict(body, requestId="other"))
        self.assertEqual(self.call("requests"), [regular, request])
        self.assertEqual(self.call(path, body), saved)

    def test_description_is_bound_to_each_submission_and_the_issued_task(self):
        plan = self.call("plans/S1-PP1")
        fields = {k: plan[k] for k in ("name", "title", "category", "cycle", "months", "items")}

        def edit(version, value):
            payload = dict(fields, version=version, description=value, reason="虚构修订")
            self.call("plans/S1-PP1", payload, method="PUT")

        edit(1, "初次说明")
        first = self.call("requests", proposal(planVersion=2))
        path = actions(first)
        edit(2, "修订说明")
        self.reject(409, path, dict(action="approve", version=1, note=""), "reviewer")
        self.call(path, dict(action="return", version=1, note="核对说明"), "reviewer")
        repeat = proposal(planVersion=3, action="resubmit", version=2)
        del repeat["requestId"]
        self.call(path, repeat)
        approved = self.call(path, dict(action="approve", version=3, note=""), "reviewer")
        edit(3, "")
        self.assertEqual([h["description"] for h in approved["history"]],
                         ["初次说明", "初次说明", "修订说明", "修订说明"])
        self.assertEqual(self.call("requests/" + first["id"]), approved)
        self.assertEqual(self.call("tasks/" + approved["taskId"])["description"], "修订说明")

    def test_return_edit_resubmit_approve_execute_and_review(self):
        self.assertEqual(self.call("requests"), [])
        initial = self.call("requests", proposal())
        path = actions(initial)
        back = self.call(path, dict(action="return", version=1, note="调整日期和方案"), "reviewer")
        self.assertEqual(back["note"], initial["note"])
        self.assertEqual(back["history"][-1]["note"], "调整日期和方案")
        resubmit = dict(action="resubmit", version=2, note="改为季度资料", planId="S1-PP2", planVersion=1,
                        startDate="2026-11-15", endDate="2026-12-02")
        pending = self.call(path, resubmit)
        self.assertEqual(self.call("requests", proposal()), pending)
        self.assertEqual(self.call("tasks"), [])
        self.assertEqual(self.call("")["tasks"], [])
        approved = self.call(path, dict(action="approve", version=3, note="同意该计划"), "reviewer")
        self.assertEqual([r["status"] for r in [initial, back, pending, approved]],
                         ["pending", "returned", "pending", "approved"])
        self.assertTrue(all(r["taskId"] is None for r in [initial, back, pending]))
        self.assertEqual(approved["version"], 4)
        history = approved["history"]
        self.assertEqual([h["version"] for h in history], [1, 2, 3, 4])
        self.assertEqual([h["action"] for h in history], ["submit", "return", "resubmit", "approve"])
        self.assertEqual([h["role"] for h in history], ["operator", "reviewer", "operator", "reviewer"])
        self.assertEqual([h["note"] for h in history], ["虚构计划预审", "调整日期和方案", "改为季度资料", "同意该计划"])
        self.assertEqual(history[:2], back["history"])
        self.assertTrue(all(h["at"].endswith("+08:00") for h in history))
        self.assertEqual(history[0]["items"], initial["items"])
        self.assertEqual(history[2]["startDate"], "2026-11-15")
        self.assertEqual(history[3]["taskId"], approved["taskId"])
        task, = self.call("tasks")
        self.assertEqual((task["status"], task["version"]), ("assigned", 1))
        self.assertEqual(task["id"], approved["taskId"])
        self.assertEqual(task["approvalRequestId"], initial["id"])
        self.assertEqual(task["history"][0]["approvalRequestId"], initial["id"])
        for field in ("planId", "planVersion", "items", "startDate", "endDate", "title"):
            self.assertEqual(task[field], pending[field])
        task_path = "tasks/" + task["id"] + "/actions"
        sent = self.call(task_path, dict(action="submit", version=1, note="初报",
                                         itemResults=dict(attendees=0, record="待补齐")))
        self.assertEqual(sent["status"], "submitted")
        self.call(task_path, dict(action="return", version=2, note="补充执行记录"), "reviewer")
        self.call(task_path, dict(action="submit", version=3, note="补报",
                                  itemResults=dict(attendees=6, record="已整理")))
        final = self.call("review", dict(action="archive", items=[dict(id=task["id"], version=4)]),
                          "reviewer")["tasks"][0]
        self.assertEqual((final["status"], final["version"]), ("archived", 5))
        self.assertEqual(final["approvalRequestId"], initial["id"])
        self.assertEqual(self.call("requests/" + initial["id"], role="manager"), approved)
        self.assertEqual(self.call("requests"), [approved])

    def test_template_change_rejects_approval_but_permits_return_and_refresh(self):
        original = self.call("requests", proposal())
        path = actions(original)
        edited = dict(name="新版虚构计划", title="新版工作", category="资料整理", months=[11], cycle="单次",
                      items=[dict(id="revised", type="text", label="改版说明")], version=1, reason="更新资料")
        self.call("plans/S1-PP1", edited, method="PUT")
        accept = dict(action="approve", version=1, note="")
        message = self.reject(409, path, accept, "reviewer")
        self.assertIn("方案已变更", message)
        self.assertIn("退回", message)
        self.assertEqual(self.call("requests"), [original])
        self.assertEqual(self.call("tasks"), [])
        self.reject(409, "requests", proposal(requestId="another"))
        self.call(path, dict(action="return", version=1, note="按新方案重提"), "reviewer")
        resend = dict(proposal(), action="resubmit", version=2)
        del resend["requestId"]
        self.reject(409, path, resend)
        pending = self.call(path, dict(resend, planVersion=2))
        self.assertEqual(pending["items"], edited["items"])
        approved = self.call(path, dict(accept, version=3), "reviewer")
        self.assertEqual([h["planVersion"] for h in approved["history"]], [1, 1, 2, 2])
        self.assertEqual(approved["history"][0]["items"], original["items"])
        task, = self.call("tasks")
        self.assertEqual((task["planVersion"], task["items"]), (2, edited["items"]))

    def test_stations_roles_and_permissions(self):
        for role in ("reviewer", "manager"):
            self.reject(403, "requests", proposal(), role)
        self.reject(403, "requests", proposal(), sid="S2")
        self.reject(403, "requests", role="manager", stations={"S2"})
        self.reject(404, "requests", proposal(planId="S2-PP1"))
        self.reject(404, "requests", proposal(planId="S1-P1"))
        current = self.call("requests", proposal())
        path = actions(current)
        self.assertEqual(self.call("requests", role="manager", sid="S2"), [])
        self.reject(404, "requests/" + current["id"], role="manager", sid="S2")
        for actor in ("manager", "operator"):
            for name in ("approve", "return"):
                self.reject(403, path, dict(action=name, version=1, note="意见"), actor)
        for actor in ("manager", "reviewer"):
            self.reject(403, path, dict(action="resubmit", version=1, note="重提"), actor)
        self.reject(403, path, dict(action="approve", version=1, note="同意"), "reviewer", stations=set())
        self.reject(404, "requests/missing/actions", dict(action="approve", version=1, note=""), "reviewer")
        self.assertEqual(self.call("requests"), [current])
        self.assertEqual(self.call("tasks"), [])

    def test_required_fields_state_versions_and_request_identity(self):
        for bad in [dict(note="  "), dict(note=None), dict(note="字" * 1001), dict(requestId=""),
                    dict(requestId="x" * 129), dict(requestId=1), dict(planVersion=True),
                    dict(startDate="2026-11-22"), dict(endDate="2026-11-31"), dict(status="approved")]:
            self.reject(400, "requests", proposal(**bad))
        for field in proposal():
            incomplete = proposal()
            del incomplete[field]
            self.reject(400, "requests", incomplete)
        self.assertEqual(self.call("requests"), [])
        initial = self.call("requests", proposal())
        self.assertEqual(self.call("requests", proposal()), initial)
        self.reject(409, "requests", proposal(note="不同内容"))
        self.reject(409, "requests", proposal(endDate="2026-11-24"))
        path = actions(initial)
        decision = dict(action="return", version=1, note="补充日期")
        for bad in [dict(note="\t"), dict(action="archive"), dict(action=[]), dict(version=True),
                    dict(note="字" * 1001), dict(planVersion=2), dict(taskId="unknown")]:
            self.reject(400, path, {**decision, **bad}, "reviewer")
        self.reject(409, path, dict(decision, version=2), "reviewer")
        resend = dict(proposal(), action="resubmit", version=1)
        del resend["requestId"]
        self.reject(409, path, resend)
        back = self.call(path, decision, "reviewer")
        self.reject(409, path, dict(decision, action="approve", version=2), "reviewer")
        self.reject(409, path, resend)
        self.reject(400, path, dict(resend, version=2, note=" "))
        self.reject(404, path, dict(resend, version=2, planId="S2-PP1"))
        self.assertEqual(self.call("requests"), [back])
        self.assertEqual(self.call("tasks"), [])

    def test_failed_approval_rolls_back_issued_task(self):
        testkit.reject_write(self.db, "fail_approval", "production_approval_requests",
                             "NEW.`status`='approved'", update=True)
        before = testkit.contents(self.db)
        initial = self.call("requests", proposal())
        with self.assertRaises(database.IntegrityError):
            self.call(actions(initial), dict(action="approve", version=1, note="通过"), "reviewer")
        self.assertEqual(self.call("tasks"), [])
        self.assertEqual(self.call("requests"), [initial])
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(testkit.contents(self.db), before)

    def test_preapproval_is_optional_and_never_an_execution_action(self):
        initial = self.call("requests", proposal())
        direct = dict(planId="S1-PP1", planVersion=1, startDate="2026-11-10", endDate="2026-11-21")
        one = self.call("tasks", direct)
        two, = self.call("dispatch", dict(preview=False, items=[direct]))["tasks"]
        self.assertNotEqual(one["id"], two["id"])
        self.assertNotIn("approvalRequestId", one)
        self.assertNotIn("approvalRequestId", two)
        self.reject(404, "tasks/" + initial["id"] + "/actions", dict(action="submit", version=1, note="执行"))
        self.reject(404, actions(one), dict(action="approve", version=1, note="通过"), "reviewer")
        self.reject(400, "tasks/" + one["id"] + "/actions", dict(action="approve", version=1, note=""), "reviewer")
        self.assertEqual(self.call("tasks"), [dict(two, taskRevision=_snapshot_digest(two)), one])
        self.assertEqual(self.call("requests"), [initial])


class ConcurrentApprovalTest(unittest.TestCase):
    def test_duplicate_approval_creates_only_one_task_and_survives_reopen(self):
        config = testkit.fresh(self)
        with database.session(config, "demo", prepare=True) as db:
            production.initialize(db)
            initial = send(db, "requests", proposal())
        gate = Barrier(2, timeout=5)
        decision = dict(action="approve", version=1, note="同意执行")
        def approve():
            gate.wait()
            with database.session(config, "demo", write=True) as conn:
                return send(conn, actions(initial), decision, "reviewer")
        with ThreadPoolExecutor(2) as pool:
            jobs = [pool.submit(approve) for _ in range(2)]
            first, second = [job.result() for job in jobs]
        self.assertEqual(first, second)
        self.assertEqual((first["version"], len(first["history"])), (2, 2))
        with database.session(config, "demo", prepare=True) as db:
            production.initialize(db)
            self.assertEqual(send(db, actions(initial), decision, "reviewer"), first)
            self.assertEqual(send(db, "requests", proposal()), first)
            for changed in [dict(decision, version=2), dict(decision, note="另一意见"),
                            dict(decision, version=2, action="return")]:
                with self.assertRaises(Problem) as caught:
                    send(db, actions(initial), changed, "reviewer")
                self.assertEqual(caught.exception.status, 409)
            task, = send(db, "tasks")
            self.assertEqual(task["id"], first["taskId"])
            self.assertEqual(task["approvalRequestId"], first["id"])
            self.assertEqual(send(db, "requests"), [first])
            self.assertEqual(testkit.orphans(db), [])
