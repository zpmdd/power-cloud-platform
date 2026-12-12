"""虚构生产工单的流转缺失、旧版兼容与整批回滚。"""
import json
import sqlite3
import unittest

from domain import Problem
from modules import production


class TaskHistoryTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("BEGIN IMMEDIATE")
        production.initialize(self.db)

    def call(self, path, body=None, role="operator", *, method=None, sid="S1"):
        verb = method or ("GET" if body is None else "POST")
        return production.handle(self.db, verb, sid, path.split("/"), {}, role, body or {})

    def act(self, task, action):
        role = "operator" if action == "submit" else "reviewer"
        return self.call("tasks/" + task["id"] + "/actions",
                         dict(action=action, note="虚构流转", version=task["version"]), role)

    def replace_history(self, task, history):
        self.db.execute("UPDATE production_tasks SET history=? WHERE id=?",
                        (json.dumps(history), task["id"]))

    def reject(self, *args, code=409, message="核实", **kwargs):
        before = list(self.db.iterdump())
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, code)
        self.assertIn(message, str(caught.exception))
        self.assertEqual(list(self.db.iterdump()), before)

    def test_public_history_check_accepts_decoded_tasks_without_editing_them(self):
        task = self.call("tasks", dict(planId="S1-PP1"))
        self.assertTrue(production.valid_task_history(task))
        missing = dict(task)
        del missing["history"]
        for invalid in (missing, dict(task, version=True), dict(task, version=2),
                        dict(task, status="submitted"), dict(task, history=None)):
            self.assertFalse(production.valid_task_history(invalid))
        self.assertNotIn("history", missing)
        self.assertEqual(self.call("tasks"), [task])

    def test_bad_assignment_is_readable_but_neither_submittable_nor_reschedulable(self):
        body = dict(planId="S1-PP1", requestId="example-history")
        task = self.call("tasks", body)
        path = "tasks/" + task["id"]
        event, = task["history"]
        submit = dict(version=1, action="submit", note="虚构填报")
        move = dict(version=1, reason="虚构调期", startDate="2027-01-01", endDate="2027-01-03")
        for history in ([], None, {"event": event}, [None], [{}], [dict(event, at=None)],
                        [dict(event, at="缺失时间")], [dict(event, role="manager")],
                        [dict(event, action="submit")], [event, event]):
            with self.subTest(history=history):
                self.replace_history(task, history)
                self.assertEqual(self.call(path)["history"], history)
                self.assertEqual(self.call("tasks")[0]["history"], history)
                self.reject(path + "/actions", submit)
                self.reject(path, move, method="PUT")
        # 原派单回执可以重放，但不可用回执反向修补存量工单。
        self.db.execute("UPDATE production_tasks SET history='[' WHERE id=?", (task["id"],))
        self.assertIsNone(self.call(path)["history"])
        self.reject(path + "/actions", submit)
        self.assertEqual(self.call("tasks", body), task)
        self.assertEqual(self.db.execute("SELECT history FROM production_tasks").fetchone()[0], "[")

    def test_missing_or_inconsistent_transitions_block_review_and_resubmission(self):
        task = self.act(self.call("tasks", dict(planId="S1-PP1")), "submit")
        path = "tasks/" + task["id"] + "/actions"
        first, sent = task["history"]
        for history in ([first], [sent], [first, None], [first, dict(sent, action=[])],
                        [first, dict(sent, role="reviewer")], [first, dict(sent, action="return", role="reviewer")]):
            with self.subTest(history=history):
                self.replace_history(task, history)
                for action in ("return", "archive"):
                    self.reject(path, dict(version=2, action=action, note="虚构审核"), "reviewer")
        self.replace_history(task, task["history"])
        returned = self.act(task, "return")
        back = returned["history"][-1]
        for history in ([first, sent], [first, back], [first, sent, sent], [first, sent, dict(back, action="archive")]):
            with self.subTest(history=history):
                self.replace_history(returned, history)
                self.reject(path, dict(version=3, action="submit", note="虚构重提"))

    def test_reschedule_chain_must_reach_the_current_dates(self):
        task = self.call("tasks", dict(planId="S1-PP1"))
        path = "tasks/" + task["id"]
        for version, month in enumerate(("01", "02"), 1):
            move = dict(version=version, startDate=f"2027-{month}-02", endDate=f"2027-{month}-03", reason="虚构调期")
            task = self.call(path, move, method="PUT")
        first, moved, latest = task["history"]
        missing = dict(moved)
        del missing["before"]
        for history in ([first, missing, latest], [first, moved, dict(latest, after={})],
                        [first, moved, dict(latest, before=moved["before"])],
                        [first, moved, dict(latest, after=moved["before"])]):
            with self.subTest(history=history):
                self.replace_history(task, history)
                self.reject(path, dict(move, version=3, endDate="2027-02-04"), method="PUT")
                self.reject(path + "/actions", dict(version=3, action="submit", note="虚构填报"))
        self.replace_history(task, task["history"])
        self.assertEqual(self.act(task, "submit")["version"], 4)

    def test_batch_failure_rolls_back_other_orders_and_can_replay_dispatch(self):
        order = dict(planId="S1-PP1", startDate="2026-10-01", endDate="2026-10-02")
        body = dict(items=[order, dict(order, endDate="2026-10-03")], preview=False, requestId="example-batch")
        receipt = self.call("dispatch", body)
        first, second = [self.act(t, "submit") for t in receipt["tasks"]]
        items = [dict(id=t["id"], version=t["version"]) for t in (first, second)]
        for history in (None, [], second["history"][:1]):
            self.replace_history(second, history)
            for action in ("archive", "return"):
                for index, rows in ((2, items), (1, items[::-1])):
                    with self.subTest(history=history, action=action, index=index):
                        self.reject("review", dict(items=rows, action=action, note="虚构复核"), "reviewer",
                                    message=f"第 {index} 项，工单流转资料")
            self.assertEqual(self.call("dispatch", body), receipt)
            self.assertEqual(self.call("tasks/" + second["id"])["history"], history)
        self.replace_history(second, second["history"])
        result = self.call("review", dict(items=items, action="archive"), "reviewer")
        self.assertEqual([(t["status"], t["version"]) for t in result["tasks"]], [("archived", 3)] * 2)
        self.assertEqual(self.call("dispatch", body), receipt)

    def test_intact_legacy_history_needs_no_optional_snapshots(self):
        task = self.call("tasks", dict(planId="S1-PP1"))
        first = {key: task["history"][0][key] for key in ("action", "role", "at", "note")}
        self.replace_history(task, [first])
        production.initialize(self.db)
        for action in ("submit", "return", "submit", "archive"):
            task = self.act(task, action)
            self.assertEqual(task["history"][0], first)
            self.assertTrue(production.valid_task_history(task))
            self.assertTrue(task.keys().isdisjoint(("planVersion", "description", "project", "approvalRequestId")))
        self.assertEqual((task["status"], task["version"], len(task["history"])), ("archived", 5, 5))

    def test_authorization_and_version_checks_still_take_precedence(self):
        task = self.call("tasks", dict(planId="S1-PP1"))
        self.replace_history(task, None)
        path = "tasks/" + task["id"] + "/actions"
        submit = dict(action="submit", note="虚构填报")
        self.reject(path, submit, "manager", code=403, message="权限")
        self.reject(path, submit, sid="S2", code=403, message="权限")
        self.reject(path, submit, code=400, message="版本须为整数")
        self.reject(path, dict(submit, version=2), message="记录已变更")
        self.reject(path, dict(submit, version=1))
