"""仅核对虚构标准、方案和工单的内存快照。"""
import unittest

from modules import standards


class ReferenceStateTest(unittest.TestCase):
    def test_current_and_historical_bindings_keep_their_versions(self):
        first, second = (dict(id=name, version=1) for name in ("虚构甲", "虚构乙"))
        original = dict(first, items=[dict(name="虚构项目")])
        stopped = dict(original, version=3, referenceStopped=True)
        update = dict(second, version=2, items=original["items"])
        latest = {row["id"]: row for row in (stopped, update)}
        self.assertEqual(standards._standard_summary(original), dict(first, itemCount=1, canReference=True))
        self.assertEqual(standards._standard_summary(stopped),
                         dict(first, version=3, referenceStopped=True, itemCount=1, canReference=False))
        self.assertEqual(original["items"], [dict(name="虚构项目")])

        selected = dict(id="虚构方案", version=1, bindings=[first, second])
        current = dict(selected, version=2, enabled=False, bindings=[second, first])
        changes = standards._reference_changes(current, selected["bindings"], latest)
        self.assertEqual(changes, dict(updates=[update], stoppedReferences=[
            dict(first, stoppedVersion=3, currentBinding=True)]))
        retained = dict(current, version=3, removed=True)
        history = standards._reference_changes(retained, selected["bindings"], latest)
        self.assertEqual(history["stoppedReferences"], [dict(first, stoppedVersion=3, currentBinding=False)])
        item = dict(standardId=first["id"], standardVersion=1)
        order = dict(planId=selected["id"], planVersion=1, inspectionItems=[item, item])
        counts = standards._impact_counts(retained, [order])
        self.assertEqual((counts["taskCount"], counts["versionTaskCount"]), (1, 0))
        self.assertEqual(counts["referenceCounts"], [dict(second, taskCount=0), dict(first, taskCount=1)])
