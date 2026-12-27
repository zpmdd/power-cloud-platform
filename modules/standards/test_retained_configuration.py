"""用虚构方案核对留存内容，只比较内存中的配置原值。"""
import unittest

from modules import standards


class RetainedConfigurationTest(unittest.TestCase):
    def test_enabled_plan_keeps_count_and_ordered_references(self):
        plan = dict(stationId="demo", id="demo-plan", version=3, name="虚构巡检甲",
                    workPlan="虚构周计划", enabled=True, cycle="每周", description="虚构说明",
                    plannedExecutionCount=2,
                    bindings=[dict(id="demo-b", version=1), dict(id="demo-a", version=4)])
        retained = standards._retained_configuration(plan)
        self.assertEqual(retained, dict(plan, removed=True, confirmed=True))
        self.assertEqual(retained["bindings"], [dict(id="demo-b", version=1), dict(id="demo-a", version=4)])
        self.assertIs(retained["enabled"], True)
        self.assertNotIn("removed", plan)

    def test_disabled_plan_keeps_zero_count_and_optional_description_absent(self):
        plan = dict(stationId="demo", id="demo-other", version=1, name="虚构巡检乙",
                    workPlan="虚构月计划", enabled=False, cycle="每月", removed=False,
                    plannedExecutionCount=0, bindings=[dict(id="demo-a", version=2)])
        retained = standards._retained_configuration(plan)
        self.assertIs(retained["removed"], True)
        self.assertIs(retained["enabled"], False)
        self.assertEqual(retained["plannedExecutionCount"], 0)
        self.assertNotIn("description", retained)
        self.assertIs(plan["removed"], False)
