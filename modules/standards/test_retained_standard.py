"""只比较虚构标准的内存版本及原绑定。"""
import unittest

from modules import standards


class RetainedStandardTest(unittest.TestCase):
    def test_original_items_group_and_pinned_version(self):
        original = dict(stationId="demo", id="demo-standard", name="虚构巡检", version=2,
                        groupName="虚构分组", deviceType="箱变", sortOrder=3, inspectionType="区域",
                        inspectionAreas=["虚构区域"], items=[dict(name="虚构乙项"), dict(name="虚构甲项")])
        retained = standards._retained_standard(original)
        self.assertEqual(retained, dict(original, version=3, previousVersion=2,
                                        referenceStopped=True, confirmed=True))
        self.assertEqual([item["name"] for item in retained["items"]], ["虚构乙项", "虚构甲项"])
        self.assertEqual(original["version"], 2)
        self.assertTrue(standards._standard_summary(original)["canReference"])
        self.assertFalse(standards._standard_summary(retained)["canReference"])

        ref = dict(id=original["id"], version=1)
        plan = dict(bindings=[ref], enabled=False)
        for current, bound in ((plan, True), (dict(plan, removed=True), False)):
            changes = standards._reference_changes(current, [ref], {ref["id"]: retained})
            self.assertEqual(changes["updates"], [])
            self.assertEqual(changes["stoppedReferences"],
                             [dict(ref, stoppedVersion=3, currentBinding=bound)])

        framework = dict(original, id="demo-empty", name="虚构空框架", version=1, items=[])
        self.assertTrue(standards._reference_open(framework))
        self.assertFalse(standards._standard_summary(framework)["canReference"])
        empty = standards._retained_standard(framework)
        self.assertTrue(empty["referenceStopped"])
        self.assertEqual(empty["items"], [])
