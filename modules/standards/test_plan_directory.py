"""仅用虚构的方案版本与工单摘要核对目录、原引用和累计。"""
import unittest

from modules import standards


class PlanDirectoryTest(unittest.TestCase):
    def test_directory_keeps_disabled_and_separates_removed_versions(self):
        names = [dict(id=key, name="虚构巡检" + key) for key in "甲乙丙丁戊"]
        latest = [
            dict(id="甲", version=1, enabled=True),
            dict(id="乙", version=2, enabled=False, removed=False),
            dict(id="丙", version=3, enabled=True, removed=True),
            dict(id="丁", version=4, enabled=False, removed=True),
        ]
        current = standards._plan_directory("demo", latest, names, removed=False)
        retained = standards._plan_directory("demo", latest, names, removed=True)
        by_id = {p["id"]: p for p in standards._plan_directory("demo", latest, names, removed=None)}

        self.assertEqual([(p["id"], p["version"], p["enabled"]) for p in current],
                         [("甲", 1, True), ("乙", 2, False), ("戊", 0, False)])
        self.assertEqual(retained, [dict(latest[2], name="虚构巡检丙"), dict(latest[3], name="虚构巡检丁")])
        self.assertEqual(by_id, {p["id"]: p for p in current + retained})

    def test_retained_plan_and_original_share_issued_totals(self):
        ref = dict(id="虚构标准", version=2)
        original = dict(id="虚构方案", version=3, bindings=[ref])
        retained = dict(original, version=4, removed=True)
        items = [dict(standardId=ref["id"], standardVersion=2, name=name) for name in ("虚构甲项", "虚构乙项")]
        tasks = [
            dict(planId=original["id"], planVersion=3, status="archived", inspectionItems=items),
            dict(planId=original["id"], status="assigned"),
        ]
        counts = standards._impact_counts(retained, tasks)
        self.assertEqual(counts, dict(taskCount=2, versionTaskCount=0, unversionedTaskCount=1,
                                      referenceCounts=[dict(ref, taskCount=1)]))
        self.assertEqual(standards._impact_counts(original, tasks), dict(counts, versionTaskCount=1))
