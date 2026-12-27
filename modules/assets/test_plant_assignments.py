"""只读虚构内存记录，核对厂站归属显示和整站成员数。"""

from copy import deepcopy
from unittest import TestCase

from modules.assets import plant_assignments


class PlantAssignmentTests(TestCase):
    station = "fictional-station"
    original = dict(kind="collector", lineName="虚构甲线", arrayName="虚构一组")

    def device(self, key, path):
        return dict(stationId=self.station, id=key, name="虚构设备", areaId="original", areaName="虚构原区",
                    areaPath=[self.station, "original"], plantAssignment=dict(version=1, target=path))

    def test_branch_and_line_counts(self):
        rows = {
            "first": self.device("first", self.original),
            "second": self.device("second", dict(self.original, arrayName="虚构二组")),
            "third": self.device("third", dict(self.original, lineName="虚构乙线")),
            "other": self.device("other", dict(kind="outgoing", lineName="虚构甲线")),
        }
        before = deepcopy(rows)
        self.assertEqual(plant_assignments.impact(rows["first"], rows), dict(version=1, expected=dict(
            stationId=self.station, deviceId="first", deviceName="虚构设备",
            areaId="original", areaName="虚构原区", areaPath=[self.station, "original"],
            beforeVersion=1, beforeTarget=self.original, branchMembers=1, branchRemaining=0,
            lineMembers=2, lineRemaining=1)))
        other = plant_assignments.impact(rows["other"], rows)["expected"]
        self.assertEqual((other["lineMembers"], other["lineRemaining"]), (1, 0))
        self.assertEqual(rows, before)

    def test_legacy_target_and_saved_versions(self):
        at = "2026-10-01T10:00:00+08:00"
        old = plant_assignments._entry(self.station, "first", 1, self.original, "operator", at)
        self.assertEqual(old, dict(stationId=self.station, deviceId="first", version=1, target=self.original,
                                   action="assign", role="operator", at=at))
        archived = dict(action="release", beforeVersion=1, beforeTarget=self.original, target=None,
                        areaId="original", areaName="虚构原区", areaPath=[self.station, "original"],
                        reason="虚构归属核对", branchMembers=1, branchRemaining=0, lineMembers=2, lineRemaining=1)
        self.assertEqual(plant_assignments._current(2, archived), dict(version=2, target=None, released=True))
        later = dict(action="assign", beforeVersion=2, beforeTarget=None, target=dict(kind="secondary"))
        self.assertEqual(plant_assignments._current(3, later), dict(version=3, target=dict(kind="secondary")))
        stamp = "2026-10-02T10:00:00+08:00"
        entry = plant_assignments._entry(self.station, "first", 2, archived, "operator", stamp)
        self.assertEqual(entry, dict(archived, stationId=self.station, deviceId="first", version=2,
                                     role="operator", at=stamp, released=True))
