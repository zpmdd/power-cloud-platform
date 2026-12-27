"""以虚构原件和已知各版记录核对计划日期，只读内存对象。"""
import json
import unittest

import changes
import domain
import inspection
from modules import inspections
from modules.exchange import snapshots


class ScheduleReceiptTest(unittest.TestCase):
    def setUp(self):
        item = dict(name="虚构检查项", inputType="text")
        standard = dict(stationId="demo", id="standard", version=2, name="虚构标准", items=[item])
        self.plan = dict(stationId="demo", id="plan", name="虚构方案", version=3, enabled=True, workPlan="虚构工作计划",
                         cycle="每月", bindings=[dict(id="standard", version=2)], standards=[standard])
        first = dict(action="assign", role="operator", at="2026-10-15T08:00:00+08:00", note="虚构方案")
        frozen = dict(item, id="standard:2:1", standardId="standard", standardVersion=2, standardName="虚构标准")
        self.order = dict(stationId="demo", id="order", title="虚构方案", planId="plan", planVersion=3,
                          workPlan="虚构工作计划", cycle="每月", occurrence=2, plannedDate="2026-11-01",
                          inspectionItems=[frozen], answers=[], result="", status="assigned", history=[first], version=1)
        self.original = domain._inspection_snapshot(self.order)
        self.order["inspectionSnapshot"] = self.original

    def test_business_year_and_cross_year_end(self):
        order = dict(self.order, workYear="2027")
        inspection._check_original_plan(order, self.plan)
        before = inspection._pending_period(order, self.original)
        self.assertEqual(before, dict(plannedDate="2026-11-01", plannedEndDate="2026-11-01"))
        dates = dict(plannedDate="2027-12-31", plannedEndDate="2028-01-02")
        self.assertEqual(inspection._requested_period(dates, before, order["workYear"]), dates)
        self.assertEqual(order["plannedDate"], "2026-11-01")

    def test_original_start_year_and_single_day(self):
        before = inspection._pending_period(self.order, self.original)
        dates = inspection._requested_period(dict(plannedDate="2026-12-09"), before, self.order.get("workYear"))
        self.assertEqual(dates, dict(plannedDate="2026-12-09", plannedEndDate="2026-12-09"))
        self.assertNotIn("workYear", self.order)

    def test_assigned_original_and_current_revision(self):
        self.assertTrue(domain.valid_task_history(self.order))
        self.assertTrue(domain.unstarted_assignment(self.order))
        original = inspection._first_assignment(self.order, self.plan, [])
        detail = inspection._withdrawal_view(self.order, "operator", original)
        self.assertEqual(detail["original"], self.order)
        self.assertTrue(detail["candidate"])
        self.assertEqual(detail["task"]["taskRevision"], domain.task_revision(self.order))
        self.assertEqual(snapshots._inspection(json.dumps(self.order), "demo", "order", None), (1, "assigned"))

    def test_retained_single_day_original(self):
        day = dict(plannedDate="2026-11-01", plannedEndDate="2026-11-01")
        event = dict(action="withdraw", role="operator", at="2026-10-16T08:00:00+08:00",
                     note="虚构排期重复", before=day)
        order = dict(self.order, version=2, history=[*self.order["history"], event])
        self.assertTrue(domain.valid_task_history(order))
        original = inspection._first_assignment(order, self.plan, [])
        view = inspection._withdrawal_view(order, "operator", original)
        self.assertFalse(view["candidate"])
        self.assertEqual(view["original"], self.order)
        self.assertEqual(view["task"], dict(order, readOnly=True, withdrawn=True, originalSchedule=day))
        self.assertEqual(inspections._inspection_metrics(order), dict(
            assignedAt=self.order["history"][0]["at"], updatedAt=event["at"], submitCount=0, returnCount=0))

    def test_retained_import_and_references_by_version(self):
        first = dict(plannedDate="2026-11-01", plannedEndDate="2026-11-01")
        span = dict(plannedDate="2026-12-31", plannedEndDate="2027-01-02")
        final = dict(plannedDate="2026-12-20", plannedEndDate="2026-12-22")
        issued = {k: v for k, v in self.order.items() if k != "occurrence"}
        history = issued["history"] + [
            dict(action="reschedule", role="operator", at="2026-10-16T08:00:00+08:00",
                 note="虚构排期调整", before=first, after=span),
            dict(action="reschedule", role="operator", at="2026-10-17T08:00:00+08:00",
                 note="虚构计划提前", before=span, after=final),
            dict(action="withdraw", role="operator", at="2026-10-18T08:00:00+08:00",
                 note="虚构重复任务", before=final),
        ]
        task = dict(issued, version=4, history=history, **final)
        raw = json.dumps(task)
        self.assertEqual(domain.task_history_view(task), dict(version=4, status="assigned", withdrawn=True, **final))
        self.assertEqual(inspection._first_assignment(task, self.plan, [issued]), issued)
        self.assertTrue(domain.valid_task_items(task, self.original))
        for version, period in enumerate((dict(plannedDate=first["plannedDate"]), span, final), 1):
            self.assertEqual(domain.task_history_view(task, version), dict(version=version, status="assigned", **period))
            self.assertEqual(snapshots._inspection(raw, "demo", "order", version), (version, "assigned"))
        self.assertIsNone(snapshots._inspection(raw, "demo", "order", None))
        self.assertEqual(json.dumps(task), raw)

    def test_same_order_receipt_after_two_schedule_events(self):
        first = dict(plannedDate="2026-11-01", plannedEndDate="2026-11-01")
        span = dict(plannedDate="2026-12-31", plannedEndDate="2027-01-02")
        final = dict(plannedDate="2026-12-21", plannedEndDate="2026-12-21")
        history = self.order["history"] + [
            dict(action="reschedule", role="operator", at="2026-10-16T08:00:00+08:00",
                 note="虚构排期调整", before=first, after=span),
            dict(action="reschedule", role="operator", at="2026-10-17T08:00:00+08:00",
                 note="虚构计划提前", before=span, after=final),
        ]
        current = dict(self.order, version=3, history=history, plannedDate="2026-12-21")
        self.assertEqual(inspection._pending_period(current, self.original), final)
        inspection._check_original_plan(current, self.plan)
        receipt = domain.task_receipt(current)
        for key in ("id", "stationId", "planVersion", "occurrence", "inspectionSnapshot", "inspectionItems", "status"):
            self.assertEqual(receipt[key], self.order[key])
        self.assertNotIn("plannedEndDate", receipt)
        self.assertEqual(receipt["history"][0], self.order["history"][0])
        self.assertEqual(receipt["taskRevision"], domain.task_revision(current))
        self.assertNotEqual(receipt["taskRevision"], domain.task_revision(self.order))
        self.assertEqual(list(changes._changes("demo", "tasks", ["order"], receipt)),
                         [("task", "调整巡检任务日期", "order", 3)])
