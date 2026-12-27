"""仅以虚构的发电月计划内存记录核对原值、分段和汇总。"""
import unittest

from changes import _changes
from modules import generation, metering, reports


class PlanTraceTest(unittest.TestCase):
    month = "2030-05"

    def entry(self, version, before, kwh, **fields):
        return dict(version=version, beforeKwh=before, kwh=kwh, role="operator",
                    reason="虚构月计划", at=f"2030-05-01T0{version}:00:00+08:00", **fields)

    def trace(self, current, *rows):
        return generation._plan_trace("demo", self.month, current, list(rows), "operator")

    def test_legacy_first_value_and_reported_zero(self):
        blank = self.trace(None)
        self.assertEqual((blank["latestVersion"], blank["activeKwh"]), (0, None))
        initial = self.trace(12)
        revised = self.trace(0, self.entry(2, 12, 0))
        for trace in (initial, revised):
            self.assertEqual((trace["firstVersion"], trace["firstKwh"]), (1, 12))
            self.assertIsNone(trace["versions"][0]["role"])
            self.assertFalse(trace["manualHistoryVerified"])
        self.assertEqual((revised["activeVersion"], revised["activeKwh"]), (2, 0))
        year, = metering._plan_rows("demo", {self.month: revised["activeKwh"]}, {})
        self.assertEqual(year["total"]["metrics"]["generation"]["planKwh"], 0)

    def test_retained_month_keeps_actual_and_other_plan(self):
        row = self.entry(1, None, 16, withdrawn_version=1, withdrawn_role="operator",
                         withdrawn_reason="虚构留痕", withdrawn_at="2030-05-01T01:30:00+08:00")
        trace = self.trace(16, row)
        self.assertEqual((trace["source"], trace["latestVersion"], trace["reentryOf"]), ("generation", 1, 1))
        self.assertEqual(trace["lastWithdrawal"]["before"], {"kwh": 16})
        self.assertIsNone(trace["firstVersion"])
        self.assertIsNone(trace["activeVersion"])
        self.assertIsNone(trace["activeKwh"])
        self.assertTrue(trace["supportsWithdrawalAndReentry"])
        summary = reports._summary([dict(plan=trace["activeKwh"], actual=9, days=1)])
        self.assertEqual((summary["hasPlan"], summary["actualKwh"], summary["dayCount"]), (False, 9, 1))
        year, = metering._plan_rows("demo", {}, {self.month: dict(kwh=7, version=1)})
        self.assertEqual(year["total"]["metrics"], {"generation": {"planKwh": None}, "export": {"planKwh": 7}})

    def test_same_value_reentry_starts_new_segment(self):
        first = self.entry(1, None, 10)
        active = self.trace(0, first, self.entry(2, 10, 0))
        fields = dict(stationId="demo", period=self.month, source="generation", version=2, confirmed=True)
        withdrawal = metering._plan_event_reference(
            active, "withdraw", dict(fields, activeKwh=0, firstVersion=1, reason="虚构留痕"))
        old = self.entry(2, 10, 0, withdrawn_version=2, withdrawn_role="operator",
                         withdrawn_reason="虚构留痕", withdrawn_at="2030-05-01T02:30:00+08:00")
        retained = self.trace(0, first, old)
        reentry = metering._plan_event_reference(
            retained, "reentry", dict(fields, reentryOf=2, kwh=0, reason="虚构月计划"))
        trace = self.trace(8, first, old, self.entry(3, None, 0), self.entry(4, 0, 8))
        self.assertTrue(trace["manualHistoryVerified"])
        self.assertEqual((trace["originalKwh"], trace["firstVersion"], trace["firstKwh"]), (10, 3, 0))
        self.assertEqual((trace["activeVersion"], trace["activeKwh"]), (4, 8))
        self.assertEqual(trace["events"][1]["reentryOf"], 2)
        self.assertIsNone(trace["reentryOf"])
        for ref, event, label in zip((withdrawal, reentry), trace["events"], ("撤回发电计划", "重新填报发电计划")):
            self.assertEqual(dict(ref, role=event["role"], at=event["at"]),
                             dict(event, stationId="demo", source="generation", period=self.month))
            labels = _changes("demo", "generation", ["plans", self.month, ref["action"]], ref)
            self.assertEqual(list(labels), [("plan", label, self.month, ref["version"])])
