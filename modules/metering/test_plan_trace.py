"""仅用虚构的内存月计划核对原值、有效段与年度目录。"""

import unittest

from modules import metering


class PlanTraceTest(unittest.TestCase):
    month = "2030-05"

    def plan(self, version, kwh, **fields):
        row = dict(period=self.month, version=version, kwh=kwh, role="operator",
                   reason="虚构月计划", at=f"2030-05-01T0{version}:00:00+08:00")
        return dict(row, **fields)

    def test_initial_value_and_reported_zero(self):
        blank = metering._plan_trace("DEMO", self.month, [], "operator")
        self.assertEqual((blank["latestVersion"], blank["activeKwh"], blank["lastWithdrawal"]), (0, None, None))
        initial = self.plan(1, 12, role=None, reason=None, at=None)
        zero = self.plan(2, 0)
        trace = metering._plan_trace("DEMO", self.month, [initial, zero], "operator")
        self.assertFalse(trace["supportsWithdrawalAndReentry"])
        self.assertFalse(trace["manualHistoryVerified"])
        self.assertEqual((trace["firstVersion"], trace["firstKwh"], trace["activeKwh"]), (1, 12, 0))
        targets = metering._active_versions({self.month: zero})
        year, = metering._plan_rows("DEMO", {}, targets)
        self.assertEqual(year["months"][4]["exportPlanVersion"], 2)
        self.assertEqual(year["total"]["metrics"]["export"]["planKwh"], 0)

    def test_retained_versions_and_remaining_months(self):
        first = self.plan(1, 10)
        last = self.plan(2, 15, withdrawn_version=2, withdrawn_role="operator",
                         withdrawn_reason="虚构记录说明", withdrawn_at="2030-05-01T02:30:00+08:00")
        trace = metering._plan_trace("DEMO", self.month, [first, last], "operator")
        self.assertEqual((trace["originalKwh"], trace["latestVersion"], trace["reentryOf"]), (10, 2, 2))
        self.assertEqual(trace["lastWithdrawal"]["before"], {"kwh": 15})
        self.assertIsNone(trace["activeVersion"])
        self.assertIsNone(trace["firstVersion"])
        self.assertIsNone(trace["firstKwh"])
        remaining = metering._active_versions({self.month: last, "2030-06": self.plan(1, 6, period="2030-06")})
        year, = metering._plan_rows("DEMO", {}, remaining)
        self.assertEqual(year["total"]["metrics"]["export"]["planKwh"], 6)
        self.assertIsNone(year["months"][4]["exportPlanVersion"])
        targets = metering._active_versions({self.month: last})
        self.assertEqual(metering._plan_rows("DEMO", {}, targets), [])
        year, = metering._plan_rows("DEMO", {self.month: 8}, targets)
        self.assertEqual(year["total"]["metrics"], {"generation": {"planKwh": 8}, "export": {"planKwh": None}})
        metric = metering._metric([(trace["activeKwh"], 7)], 1)
        self.assertEqual((metric["actualKwh"], metric["dayCount"], metric["deviationKwh"]), (7, 1, None))

    def test_current_segment_first_version(self):
        old = self.plan(1, 11, withdrawn_version=1, withdrawn_role="operator",
                        withdrawn_reason="虚构记录说明", withdrawn_at="2030-05-01T01:30:00+08:00")
        trace = metering._plan_trace("DEMO", self.month, [old, self.plan(2, 0), self.plan(3, 9)], "operator")
        self.assertTrue(trace["manualHistoryVerified"])
        self.assertEqual((trace["originalKwh"], trace["lastWithdrawal"]["version"]), (11, 1))
        self.assertEqual((trace["firstVersion"], trace["firstKwh"]), (2, 0))
        self.assertEqual((trace["activeVersion"], trace["activeKwh"]), (3, 9))
        self.assertEqual(trace["events"][1]["reentryOf"], 1)
        self.assertIsNone(trace["reentryOf"])
