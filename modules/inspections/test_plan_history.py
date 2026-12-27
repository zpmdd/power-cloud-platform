"""只读内存中的虚构巡检记录。"""
import json
import unittest

import domain
from modules import inspections
from modules.exchange import snapshots


class PlanHistoryTest(unittest.TestCase):
    def setUp(self):
        self.first = dict(action="assign", role="operator", at="2026-11-09T10:00:00+08:00", note="虚构巡检")
        original = dict(plannedDate="2026-11-15", plannedEndDate="2026-11-15")
        span = dict(plannedDate="2026-12-31", plannedEndDate="2027-01-02")
        final = dict(plannedDate="2026-12-21", plannedEndDate="2026-12-21")
        history = [
            self.first,
            dict(action="reschedule", role="operator", at="2026-11-10T10:00:00+08:00",
                 note="虚构计划窗口变动", before=original, after=span),
            dict(action="reschedule", role="operator", at="2026-11-11T10:00:00+08:00",
                 note="虚构计划提前", before=span, after=final),
        ]
        issued = dict(stationId="demo", id="sample", planId="plan", planVersion=2, workYear="2026",
                      occurrence=3, plannedDate=original["plannedDate"], version=1, status="assigned",
                      history=[self.first], result="", answers=[],
                      inspectionItems=[dict(id="item", name="虚构检查项", inputType="text")])
        self.task = dict(issued, plannedDate=final["plannedDate"], history=history, version=3,
                         inspectionSnapshot=domain._inspection_snapshot(issued))

    def test_assigned_plan_and_original_items(self):
        task = self.task
        original = task["inspectionSnapshot"]
        self.assertIs(domain.task_summary(task, original), task)
        self.assertEqual(inspections._inspection_metrics(task),
                         dict(assignedAt=self.first["at"], updatedAt=task["history"][-1]["at"],
                              submitCount=0, returnCount=0))
        self.assertEqual(inspections._assigned_day(task), "2026-11-09")
        self.assertTrue(inspections._matches_period(task, "2026", "2026-12-21", "2026-12-21"))
        self.assertEqual(domain.task_history_view(task),
                         dict(version=3, status="assigned", plannedDate="2026-12-21"))
        self.assertEqual(domain._inspection_snapshot(task), original)

    def test_plan_at_each_referenced_version(self):
        answers = [dict(itemId="item", value="虚构结果")]
        history = self.task["history"] + [
            dict(action="submit", role="operator", at="2026-12-21T09:00:00+08:00",
                 note="虚构初次记录", answers=answers),
            dict(action="return", role="reviewer", at="2026-12-21T10:00:00+08:00", note="虚构补充意见"),
            dict(action="submit", role="operator", at="2026-12-21T11:00:00+08:00",
                 note="虚构记录", answers=answers),
            dict(action="archive", role="reviewer", at="2026-12-21T12:00:00+08:00", note="虚构归档"),
        ]
        task = dict(self.task, history=history, version=7, status="archived", answers=answers, result="虚构记录")
        raw = json.dumps(task)
        self.assertIs(domain.task_summary(task, task["inspectionSnapshot"]), task)
        self.assertEqual(domain.task_history_view(task, 1),
                         dict(version=1, status="assigned", plannedDate="2026-11-15"))
        self.assertEqual(domain.task_history_view(task, 2),
                         dict(version=2, status="assigned", plannedDate="2026-12-31", plannedEndDate="2027-01-02"))
        statuses = ("assigned", "assigned", "assigned", "submitted", "returned", "submitted", "archived")
        for version, status in enumerate(statuses, 1):
            self.assertEqual(snapshots._inspection(raw, "demo", "sample", version), (version, status))
        self.assertEqual(snapshots._inspection(raw, "demo", "sample", None), (7, "archived"))
        self.assertEqual(json.dumps(task), raw)

    def test_original_text_order_without_dates(self):
        task = dict(history=[self.first], version=1, status="assigned")
        self.assertEqual(domain.task_history_view(task), dict(version=1, status="assigned"))
        self.assertIs(domain.task_summary(task), task)
