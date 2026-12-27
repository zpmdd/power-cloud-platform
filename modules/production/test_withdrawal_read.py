"""仅用虚构的既有工单字典核对展示，不连接数据库或办理业务。"""
import json
import unittest

import changes
from domain import _snapshot_digest
from modules import production


class WithdrawalReadTest(unittest.TestCase):
    def setUp(self):
        self.plan = dict(stationId="demo", id="plan-demo", version=2, name="虚构整理方案",
                         title="虚构记录整理", description="", category="资料", cycle="月度",
                         months=[4], items=[dict(id="record", label="虚构说明", type="text")])
        self.initial = dict(startDate="2026-04-29", endDate="2026-04-30")
        self.current = dict(startDate="2026-05-01", endDate="2026-05-02")
        first = dict(action="assign", at="2026-04-20T08:00:00+08:00", role="operator",
                     note=self.plan["name"], planVersion=2, project="虚构项目部", description="")
        self.issued = dict(self.initial, stationId="demo", id="prod-demo", planId=self.plan["id"],
                           planName=self.plan["name"], planVersion=2, project=first["project"], description="",
                           title=self.plan["title"], category="资料", cycle="月度", items=self.plan["items"],
                           result="", itemResults={}, status="assigned", version=1, history=[first])
        change = dict(action="reschedule", at="2026-04-21T08:00:00+08:00", role="operator",
                      note="虚构计划调整", before=self.initial, after=self.current)
        self.scheduled = dict(self.issued, **self.current, version=2, history=[first, change])
        last = dict(action="withdraw", at="2026-04-22T08:00:00+08:00", role="operator",
                    note="虚构重复安排", before=self.current)
        self.retained = dict(self.scheduled, version=3, history=[first, change, last])

    def original(self, task):
        self.assertTrue(production.valid_task_history(task))
        self.assertTrue(production._unstarted(task))
        first = production._original_assignment(task, self.plan)
        self.assertEqual(first, self.issued)
        row = dict(self.initial, planId=self.plan["id"], planVersion=2)
        payload = json.dumps([False, [row]], sort_keys=True, separators=(",", ":"))
        receipts = [("demo-request", payload, json.dumps(self.issued))]
        return production._direct_receipts({task["id"]: first}, receipts)[task["id"]]

    def test_direct_original_and_current_revision(self):
        original = self.original(self.scheduled)
        data = production._withdrawal_view(dict(self.scheduled), original, "operator")
        self.assertTrue(data["candidate"])
        self.assertEqual(data["original"], self.issued)
        self.assertEqual(data["task"], dict(self.scheduled, taskRevision=_snapshot_digest(self.scheduled)))

    def test_retained_history_keeps_both_schedules(self):
        original = self.original(self.retained)
        data = production._withdrawal_view(dict(self.retained), original, "operator")
        self.assertEqual(data, dict(candidate=False, original=self.issued,
                                    task=dict(self.retained, withdrawn=True, readOnly=True,
                                              originalSchedule=self.initial)))
        self.assertEqual(production._task_view(dict(self.retained), original=original), data["task"])

    def test_retained_receipt_matches_prior_version_and_activity_label(self):
        original = self.original(self.scheduled)
        receipt = production._task_view(dict(self.retained), original=original)
        self.assertEqual(receipt["version"], self.scheduled["version"] + 1)
        self.assertEqual(receipt["history"][:-1], self.scheduled["history"])
        self.assertEqual(receipt["history"][-1]["before"], self.current)
        self.assertEqual(receipt["originalSchedule"], self.initial)
        self.assertEqual(receipt, dict(self.retained, readOnly=True, withdrawn=True, originalSchedule=self.initial))
        self.assertEqual(list(changes._production(["tasks", original["id"], "withdraw"], receipt)),
                         [("production", "撤回误派生产任务", original["id"], 3)])

    def test_plan_history_counts_each_issued_number_once(self):
        legacy = dict(self.issued, id="prod-legacy", history=[dict(action="assign", role="operator",
                                                                  at="2026-04-01T08:00:00+08:00")])
        for key in ("project", "description", "planVersion"):
            del legacy[key]
        answers = {"record": "虚构整理完成"}
        events = [
            dict(action="submit", role="operator", at="2026-04-02T08:00:00+08:00",
                 note="虚构初次整理", itemResults={"record": "虚构初稿"}),
            dict(action="return", role="reviewer", at="2026-04-03T08:00:00+08:00", note="虚构补充"),
            dict(action="submit", role="operator", at="2026-04-04T08:00:00+08:00",
                 note="虚构补完", itemResults=answers),
            dict(action="archive", role="reviewer", at="2026-04-05T08:00:00+08:00", note=""),
        ]
        archived = dict(legacy, version=5, history=legacy["history"] + events, status="archived",
                        result="虚构补完", itemResults=answers)
        kept = production._task_view(dict(self.retained), original=self.original(self.retained))
        rows = [kept, production._task_view(dict(archived))]
        self.assertEqual(production._task_scope(rows, "effective"), [archived])
        self.assertEqual(production._task_scope(rows, "withdrawn"), [kept])
        self.assertEqual(production._task_scope(rows, "history"), [kept, archived])
        self.assertEqual(production._plan_counts(rows), dict(issued=2, effective=1, withdrawn=1, executed=1))
