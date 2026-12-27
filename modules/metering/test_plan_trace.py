"""仅用虚构的内存月计划核对原值、有效段与年度目录。"""

import unittest

from changes import _changes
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
        self.assertTrue(trace["supportsWithdrawalAndReentry"])
        self.assertFalse(trace["manualHistoryVerified"])
        self.assertFalse(trace["withdrawalCandidate"])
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

    def test_current_segment_event_references(self):
        first = self.plan(1, 11, withdrawn_version=1, withdrawn_role="operator",
                          withdrawn_reason="虚构留痕", withdrawn_at="2030-05-01T01:30:00+08:00")
        rows = [first, self.plan(2, 0), self.plan(3, 9)]
        active = metering._plan_trace("DEMO", self.month, rows, "operator")
        key = dict(stationId="DEMO", source="export", period=self.month)
        fields = dict(key, version=3, confirmed=True, reason="虚构月计划")
        withdrawal = metering._plan_event_reference(active, "withdraw", dict(fields, firstVersion=2, activeKwh=9))
        self.assertEqual(withdrawal, dict(key, action="withdraw", version=3, reason="虚构月计划",
                                          before={"kwh": 9}, after=None))
        last = self.plan(3, 9, withdrawn_version=3, withdrawn_role="operator",
                         withdrawn_reason="虚构月计划", withdrawn_at="2030-05-01T03:30:00+08:00")
        retained = metering._plan_trace("DEMO", self.month, [*rows[:2], last], "operator")
        reentry = metering._plan_event_reference(retained, "reentry", dict(fields, reentryOf=3, kwh=0))
        self.assertEqual(reentry, dict(key, action="reentry", version=4, reentryOf=3, reason="虚构月计划",
                                       before=None, after={"kwh": 0}))
        for ref, label in ((withdrawal, "撤回上网计划"), (reentry, "重新填报上网计划")):
            labels = _changes("DEMO", "metering", ["plans", self.month, ref["action"]], ref)
            self.assertEqual(list(labels), [("gridPlan", label, self.month, ref["version"])])
