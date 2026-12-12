"""虚构生产预审，使用独立 SQLite 库验证审批和原生产工单的关系。"""
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier
from urllib.parse import urlsplit

from domain import Problem
from modules import production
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


class ApprovalTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("BEGIN IMMEDIATE")
        production.initialize(self.db)

    def call(self, *args, **kwargs):
        return send(self.db, *args, **kwargs)

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertTrue(str(caught.exception).strip())
        return str(caught.exception)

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
        initial = self.call("requests", proposal())
        self.db.execute("""
            CREATE TEMP TRIGGER fail_approval BEFORE UPDATE ON production_approval_requests
            WHEN NEW.status='approved' BEGIN SELECT RAISE(ABORT, '模拟审批写入失败'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.call(actions(initial), dict(action="approve", version=1, note="通过"), "reviewer")
        self.assertEqual(self.call("tasks"), [])
        self.assertEqual(self.call("requests"), [initial])
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM sqlite_master").fetchone()[0], 0)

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
        self.assertEqual(self.call("tasks"), [two, one])
        self.assertEqual(self.call("requests"), [initial])


class ConcurrentApprovalTest(unittest.TestCase):
    def test_duplicate_approval_creates_only_one_task_and_survives_reopen(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            path = Path(folder) / "approval.sqlite"
            with closing(sqlite3.connect(path)) as db, db:
                db.row_factory = sqlite3.Row
                production.initialize(db)
                initial = send(db, "requests", proposal())
            gate = Barrier(2, timeout=5)
            decision = dict(action="approve", version=1, note="同意执行")

            def approve():
                with closing(sqlite3.connect(path)) as conn, conn:
                    conn.row_factory = sqlite3.Row
                    gate.wait()
                    conn.execute("BEGIN IMMEDIATE")
                    return send(conn, actions(initial), decision, "reviewer")

            with ThreadPoolExecutor(2) as pool:
                jobs = [pool.submit(approve) for _ in range(2)]
                first, second = [job.result() for job in jobs]
            self.assertEqual(first, second)
            self.assertEqual((first["version"], len(first["history"])), (2, 2))
            with closing(sqlite3.connect(path)) as db, db:
                db.row_factory = sqlite3.Row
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
                self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
