"""以虚构原件和已知各版记录核对计划日期，只读内存对象。"""
import unittest

import changes
import domain
import inspection


class ScheduleReceiptTest(unittest.TestCase):
    def setUp(self):
        item = dict(name="虚构检查项", inputType="text")
        standard = dict(stationId="demo", id="standard", version=2, name="虚构标准", items=[item])
        self.plan = dict(stationId="demo", id="plan", version=3, enabled=True, workPlan="虚构工作计划",
                         cycle="每月", standards=[standard])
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
