"""用虚构的内存月行和版本记录核对两类计划基准。"""
import unittest

from domain import report_snapshot
from modules import generation, metering
from modules.reports.grid import _snapshot
from modules.reports.reconciliation import _plan_basis


class PlanBasisTests(unittest.TestCase):
    month = "2030-05"

    def entry(self, version, kwh, **fields):
        return dict(version=version, kwh=kwh, role="operator", reason="虚构月计划",
                    at=f"2030-05-01T0{version}:00:00+08:00", **fields)

    def month_row(self, generated, supplied, generation_version, export_version):
        return dict(month=self.month, generationPlanVersion=generation_version, exportPlanVersion=export_version,
                    metrics=dict(generation=dict(planKwh=generated), export=dict(planKwh=supplied)))

    def test_independent_segment_origins(self):
        old = self.entry(2, 0, beforeKwh=10, withdrawn_version=2, withdrawn_role="operator",
                         withdrawn_reason="虚构留痕", withdrawn_at="2030-05-01T02:30:00+08:00")
        generated = generation._plan_trace("demo", self.month, 8, [
            self.entry(1, 10, beforeKwh=None), old, self.entry(3, 0, beforeKwh=None),
            self.entry(4, 8, beforeKwh=0)], "operator")
        previous = self.entry(1, 11, withdrawn_version=1, withdrawn_role="operator",
                              withdrawn_reason="虚构留痕", withdrawn_at="2030-05-01T01:30:00+08:00")
        supplied = metering._plan_trace("demo", self.month, [
            previous, self.entry(2, 6), self.entry(3, 9)], "operator")
        meter = metering.monthly_report("demo", self.month_row(8, 9, 4, 3), [])
        plan = dict(stationId="demo", month=self.month, planVersion=4, planKwh=8)
        basis = _plan_basis(meter, plan, dict(generation=generated, export=supplied))
        self.assertEqual((generated["originalKwh"], supplied["originalKwh"]), (10, 11))
        self.assertEqual(basis, dict(firstPlans=dict(generation=0, export=6),
                                     firstPlanVersions=dict(generation=3, export=2)))

    def test_continuous_legacy_values(self):
        generated = generation._plan_trace("demo", self.month, 0, [self.entry(2, 0, beforeKwh=12)], "operator")
        initial = dict(version=1, kwh=0, role=None, reason=None, at=None)
        supplied = metering._plan_trace("demo", self.month, [initial, self.entry(2, 7)], "operator")
        meter = metering.monthly_report("demo", self.month_row(0, 7, 2, 2), [])
        plan = dict(stationId="demo", month=self.month, planVersion=2, planKwh=0)
        basis = _plan_basis(meter, plan, dict(generation=generated, export=supplied))
        self.assertEqual(basis, dict(firstPlans=dict(generation=12, export=0),
                                     firstPlanVersions=dict(generation=1, export=1)))

    def test_unreported_month_and_reported_zero_in_snapshot(self):
        row = self.month_row(None, 0, 0, 1)
        meter = metering.monthly_report("demo", row, [])
        plan = dict(stationId="demo", month=self.month, planVersion=0, planKwh=None)
        supplied = metering._plan_trace("demo", self.month, [self.entry(1, 0)], "operator")
        self.assertEqual(_plan_basis(meter, plan, dict(export=supplied)),
                         dict(firstPlans=dict(generation=None, export=0),
                              firstPlanVersions=dict(generation=None, export=1)))
        next_row = dict(self.month_row(8, None, 4, None), month="2030-06")
        annual = dict(stationId="demo", year="2030", months=[row, next_row])
        expected = report_snapshot(dict(grid=annual, status="unknown", dailyVersions=[],
                                        generationPlanVersions={self.month: 0, "2030-06": 4}))
        self.assertEqual(_snapshot(annual, "unknown", {self.month: [], "2030-06": []}), expected)
