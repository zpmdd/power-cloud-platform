"""只读虚构内存清单及已有显示名记录，核对分支、原值和版本。"""

from copy import deepcopy
from unittest import TestCase

from modules.assets import plant_branch_names as names


class PlantBranchNameTests(TestCase):
    sid = "fictional"
    path = dict(kind="collector", lineName="虚构甲线", arrayName="虚构方阵")

    def devices(self, *paths):
        return {i: dict(stationId=self.sid, plantAssignment=dict(target=path, version=1))
                for i, path in enumerate(paths)}

    def test_named_branches_from_current_assignments(self):
        items = self.devices(self.path, self.path, dict(self.path, lineName="虚构乙线"),
                             dict(kind="outgoing", lineName="虚构甲线"), dict(kind="primary", voltageKv="35"),
                             dict(kind="secondary"), dict(kind="auxiliary"))
        original = deepcopy(items)
        rows = names._directory(self.sid, items, [])
        self.assertEqual(len(rows), 6)
        self.assertCountEqual([r["displayName"] for r in rows.values()],
                              ["虚构方阵", "虚构方阵", "虚构甲线", "虚构乙线", "虚构甲线", "35 kV 设备"])
        self.assertTrue(all(r["displayName"] == r["originalName"] and r["version"] == 0 for r in rows.values()))
        self.assertEqual(items, original)

    def test_saved_display_is_scoped_to_the_original_line(self):
        key = names._id(self.sid, self.path)
        stored = dict(id=key, stationId=self.sid, path=self.path, version=2, originalName="虚构方阵",
                      displayName="虚构东组", previousDisplayName="虚构甲组", reason="虚构资料核对",
                      role="operator", at="2026-01-01T09:10:00+08:00")
        other = dict(self.path, lineName="虚构乙线")
        active = names._directory(self.sid, self.devices(other), [stored])
        self.assertEqual(len(active), 2)
        self.assertEqual(active[names._id(self.sid, other)]["displayName"], "虚构方阵")
        both = names._directory(self.sid, self.devices(other, dict(self.path)), [stored])
        self.assertEqual(both[key], stored)
        self.assertEqual((both[key]["path"]["arrayName"], both[key]["version"]), ("虚构方阵", 2))
