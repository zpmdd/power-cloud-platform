"""虚构生产任务的独立 MySQL 测试。"""
import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import database
import domain
import server
import testkit
from modules import production, standards


def request(db, path="", body=None, role="operator", sid="S1"):
    url = urlsplit(path)
    tail = url.path.split("/") if url.path else []
    query = parse_qs(url.query, keep_blank_values=True)
    return production.handle(db, "GET" if body is None else "POST", sid, tail, query, role, body or {})


class ProductionTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        production.initialize(self.db)
        self.db.begin_write()

    def assign(self, plan="S1-PP1", **dates):
        return request(self.db, "tasks", dict(planId=plan, **dates))

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(domain.Problem) as caught:
            request(self.db, *args, **kwargs)
        self.assertEqual(caught.exception.status, status)

    def test_initialization_preserves_data_and_caller_transaction(self):
        before = testkit.contents(self.db)
        task = self.assign()
        production.initialize(self.db)
        result = request(self.db)
        self.assertEqual([p["id"] for p in result["plans"]], ["S1-PP1", "S1-PP2"])
        self.assertEqual(result["tasks"], [task])
        self.assertEqual(result, json.loads(json.dumps(result, allow_nan=False)))
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(testkit.contents(self.db), before)

    def test_submit_return_resubmit_archive(self):
        initial = self.assign("S1-PP2")
        path = "tasks/" + initial["id"]
        action = path + "/actions"
        first = dict(attendees=6, record="待补齐")
        final = dict(attendees=7, record="已整理")
        sent = request(self.db, action, dict(action="submit", version=1, note="已录入", itemResults=first))
        back = request(self.db, action, dict(action="return", version=2, note="补全记录"), "reviewer")
        self.assertEqual((back["result"], back["itemResults"]), ("已录入", first))
        self.reject(409, action, dict(action="archive", version=3), "reviewer")
        resent = request(self.db, action, dict(action="submit", version=3, note="已补全", itemResults=final))
        done = request(self.db, action, dict(action="archive", version=4), "reviewer")
        steps = [initial, sent, back, resent, done]
        self.assertEqual([t["version"] for t in steps], [1, 2, 3, 4, 5])
        self.assertEqual([t["status"] for t in steps],
                         ["assigned", "submitted", "returned", "submitted", "archived"])
        self.assertEqual((done["result"], done["itemResults"]), ("已补全", final))
        history = done["history"]
        self.assertEqual([e["action"] for e in history], ["assign", "submit", "return", "submit", "archive"])
        self.assertEqual([e["role"] for e in history], ["operator", "operator", "reviewer", "operator", "reviewer"])
        self.assertTrue(all(e["at"].endswith("+08:00") for e in history))
        self.assertEqual(history[2]["note"], "补全记录")
        self.assertEqual([e["itemResults"] for e in history if e["action"] == "submit"], [first, final])
        for name, role in [("submit", "operator"), ("archive", "reviewer"), ("return", "reviewer")]:
            self.reject(409, action, dict(action=name, version=5, note="重复操作"), role)
        self.assertEqual(request(self.db, path, role="manager"), done)

    def test_individual_assignment_preserves_plan_and_returns_task_fields(self):
        source = production.templates.current(self.db, "S1", "S1-PP1")
        work = dict(year="2027", title="核对虚构资料", category="资料复查", cycle="逐季",
                    remark="本次补充虚构记录", extraItems=[dict(id="extra1", type="text", label="补充说明")])
        task = self.assign(planVersion=source["version"], project=production.sites.station_project("S1"),
                           work=work, startDate="2026-12-30", endDate="2027-01-03", requestId="demo-individual")
        saved = request(self.db, "tasks/" + task["id"])
        self.assertEqual((saved["workYear"], saved["dispatchRemark"]), ("2027", work["remark"]))
        self.assertEqual([saved[k] for k in ("title", "category", "cycle")], ["核对虚构资料", "资料复查", "逐季"])
        self.assertEqual(saved["items"], source["items"] + work["extraItems"])
        self.assertEqual(production.templates.current(self.db, "S1", "S1-PP1"), source)

    def test_assign_one_work_task_keeps_issued_snapshot(self):
        original = production.templates.current(self.db, "S1", "S1-PP1")
        entry = dict(title="核对虚构巡查记录", category="资料核对", cycle="每月", months=[11],
                     items=[dict(id="check1", type="text", label="核对结果")])

        def revise(version, work):
            body = dict(version=version, workTask=work, reason="调整虚构任务")
            return production.handle(self.db, "PUT", "S1", ["plans", original["id"]], {}, "operator", body)

        plan = revise(original["version"], entry)
        selected = plan["workTasks"][0]
        work = dict(year="2027", remark="虚构演示", extraItems=[],
                    **{key: entry[key] for key in ("title", "category", "cycle")})
        task = self.assign(planVersion=plan["version"], project=production.sites.station_project("S1"),
                           startDate="2026-11-01", endDate="2026-11-30", workTaskId=selected["id"], work=work)
        revised = revise(plan["version"], dict(selected, title="下批虚构记录复查"))
        self.assertEqual(production.templates.current(self.db, "S1", original["id"]), revised)
        self.assertEqual(revised["items"], original["items"])
        saved = request(self.db, "tasks/" + task["id"])
        self.assertEqual((saved["workTaskId"], saved["planVersion"], saved["workYear"]),
                         (selected["id"], plan["version"], "2027"))
        self.assertEqual((saved["title"], saved["items"]), (entry["title"], entry["items"]))

    def test_single_text_and_plan_snapshot(self):
        task = self.assign()
        self.db.execute("UPDATE production_plans SET title='新任务',items='[]' WHERE id='S1-PP1'")
        self.reject(400, "tasks", dict(planId="S1-PP1"))
        sent = request(self.db, "tasks/" + task["id"] + "/actions",
                       dict(action="submit", version=1, note="  已汇总  "))
        self.assertEqual(sent["title"], task["title"])
        self.assertEqual(sent["items"], task["items"])
        self.assertEqual(sent["itemResults"], {"summary": "已汇总"})

    def test_invalid_item_values_do_not_change_task(self):
        task = self.assign("S1-PP2")
        path = "tasks/" + task["id"] + "/actions"
        for values in [None, [], {}, dict(attendees=3), dict(attendees=1, record="未知"),
                       dict(attendees=3, record="已整理", extra=2)] + [
                           dict(attendees=v, record="已整理") for v in (True, -1, 2.5, "3", 10001)]:
            with self.subTest(values=values):
                self.reject(400, path, dict(action="submit", version=1, note="已录入", itemResults=values))
        self.assertEqual(request(self.db, "tasks"), [task])

    def test_assignment_dates_and_invalid_fields(self):
        for dates in [dict(startDate="2026-11-01"), dict(endDate="2026-11-30"),
                      dict(startDate=None, endDate="2026-11-02"),
                      dict(startDate="20261101", endDate="2026-11-02"),
                      dict(startDate="2026-02-29", endDate="2026-03-01"),
                      dict(startDate="2026-11-12", endDate="2026-11-11"),
                      dict(startDate="2026-12-01", endDate="2026-12-31"), dict(status="archived")]:
            self.reject(400, "tasks", dict(planId="S1-PP2", **dates))
        for value in [None, "", 1, []]:
            self.reject(400, "tasks", dict(planId=value))
        self.assertEqual(request(self.db, "tasks"), [])
        task = self.assign("S1-PP2", startDate="2028-02-29", endDate="2028-02-29")
        self.assertEqual(task["startDate"], "2028-02-29")

    def test_roles_version_and_state_guards(self):
        for role in ("manager", "reviewer"):
            self.reject(403, "tasks", dict(planId="S1-PP1"), role)
        task = self.assign()
        path = "tasks/" + task["id"] + "/actions"
        submit = dict(action="submit", version=1, note="已汇总")
        for role in ("manager", "reviewer"):
            self.reject(403, path, submit, role)
        for bad in [dict(note=v) for v in ("  ", "字" * 1001, 42, None)] + [
                dict(version=True), dict(version="1"), dict(action=[]), dict(action="assign"),
                dict(itemResults={"summary": " "}), dict(status="archived")]:
            self.reject(400, path, {**submit, **bad})
        self.reject(409, path, dict(action="archive", version=1), "reviewer")
        sent = request(self.db, path, submit)
        self.reject(409, path, submit)
        self.reject(409, path, dict(submit, version=2))
        for role in ("operator", "manager"):
            for name in ("return", "archive"):
                self.reject(403, path, dict(action=name, version=2, note="意见"), role)
        self.reject(400, path, dict(action="return", version=2, note="  "), "reviewer")
        self.reject(400, path, dict(action="archive", version=2, itemResults={}), "reviewer")
        self.assertEqual(request(self.db, "tasks"), [sent])

    def test_maintenance_filters(self):
        plan = request(self.db, "plans/S1-PP2")
        self.assertEqual(request(self.db, "plans?category=培训&q=季度"), [plan])
        first = self.assign()
        second = self.assign("S1-PP2", startDate="2027-05-11", endDate="2027-05-31")
        self.assertEqual(request(self.db, "tasks"), [second, first])
        filters = "tasks?year=2027&month=2027-05&planId=S1-PP2&category=培训&status=assigned&q=班组"
        self.assertEqual(request(self.db, filters, role="manager"), [second])
        for query in ["year=2025", "month=2027-11", "status=archived", "q=无此任务", "planId=S2-PP2"]:
            self.assertEqual(request(self.db, "tasks?" + query), [])
        for query in ["status=done", "q=", "year=20", "month=2027-13", "year=2026&year=2027", "unknown=1"]:
            self.reject(400, "tasks?" + query)
        self.reject(404, "tasks/missing")
        self.reject(404, "tasks/" + first["id"] + "/other", {})

    def test_station_isolation(self):
        task = self.assign()
        site = request(self.db, role="manager", sid="S2")
        self.assertEqual(site["tasks"], [])
        self.assertEqual({p["stationId"] for p in site["plans"]}, {"S2"})
        self.reject(404, "plans/S1-PP1", role="manager", sid="S2")
        self.reject(404, "tasks/" + task["id"], role="manager", sid="S2")
        self.reject(404, "tasks", dict(planId="S2-PP1"))
        self.reject(403, "tasks", dict(planId="S2-PP1"), "manager", "S2")
        self.assertEqual(request(self.db, "tasks"), [task])

    @patch.dict(server.REGISTRY, {"production": production})
    def test_station_gate_and_inspection_separation_through_router(self):
        domain.initialize(self.db)
        standards.initialize(self.db)
        server.REGISTRY["evidence"].initialize(self.db)
        base = "/api/stations/S1/"
        for role in ("operator", "reviewer"):
            with self.assertRaises(domain.Problem) as caught:
                server.route(self.db, "GET", urlsplit("/api/stations/S2/production/plans"), role, {})
            self.assertEqual(caught.exception.status, 403)
        tasks = urlsplit(base + "tasks")
        inspection = server.route(self.db, "POST", tasks, "operator", dict(planId=domain.plans("S1")[0]["id"]))
        work = server.route(self.db, "POST", urlsplit(base + "production/tasks"), "operator", dict(planId="S1-PP1"))
        self.reject(404, "tasks", dict(planId=inspection["planId"]))
        self.reject(404, "tasks/" + inspection["id"] + "/actions", dict(action="submit", version=1, note="已完成"))
        self.assertEqual(server.route(self.db, "GET", tasks, "manager", {}), [inspection])
        self.assertEqual(request(self.db, "tasks"), [work])


class ConcurrentSubmissionsTest(unittest.TestCase):
    def test_same_version_writes_once_and_survives_reopen(self):
        config = testkit.fresh(self)
        with database.session(config, "demo", prepare=True) as db:
            production.initialize(db)
            task = request(db, "tasks", dict(planId="S1-PP1"))
        gate = Barrier(2, timeout=5)
        def submit(note):
            try:
                gate.wait()
                with database.session(config, "demo", write=True) as conn:
                    request(conn, "tasks/" + task["id"] + "/actions",
                            dict(action="submit", version=1, note=note))
                    return 200
            except domain.Problem as exc:
                return exc.status
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sorted(pool.map(submit, ["第一份", "第二份"])), [200, 409])
        with database.session(config, "demo", prepare=True) as reopened:
            production.initialize(reopened)
            saved, = request(reopened, "tasks")
            self.assertEqual((saved["status"], saved["version"], len(saved["history"])), ("submitted", 2, 2))
            self.assertEqual(saved["history"][-1]["note"], saved["result"])
