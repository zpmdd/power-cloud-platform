"""仅核对虚构设备的已存相对点和版本展示。"""

import unittest

from modules.assets import position_history


class PositionHistoryTest(unittest.TestCase):
    def setUp(self):
        self.empty = dict(stationId="example", id="device", name="虚构设备", areaId="zone",
                          areaName="虚构区域", version=8, position=None, locked=False,
                          updatedAt="2026-01-01T09:10:00+08:00")

    def test_saved_point_before_unmarked_version(self):
        previous = dict(self.empty, version=7, position=dict(x=0, y=0.123456789),
                        updatedAt="2026-01-01T09:00:00+08:00")
        row = position_history.entry(previous, self.empty, "operator", "虚构点位误标")
        self.assertEqual(row, dict(stationId="example", deviceId="device", deviceName="虚构设备",
                                   areaId="zone", areaName="虚构区域", beforeVersion=7, version=8,
                                   beforePosition=dict(x=0, y=0.123456789), position=None,
                                   beforeLocked=False, locked=False, action="clear", reason="虚构点位误标",
                                   role="operator", at=self.empty["updatedAt"]))

    def test_replacement_and_move_use_adjacent_versions(self):
        marked = dict(self.empty, version=9, position=dict(x=0.2, y=1), updatedAt="2026-01-01T09:15:00+08:00")
        moved = dict(marked, version=10, position=dict(x=0.3, y=1), locked=True, updatedAt="2026-01-01T09:20:00+08:00")
        first = position_history.entry(self.empty, marked, "operator", None)
        second = position_history.entry(marked, moved, "operator", None)
        self.assertEqual((first["action"], first["beforeVersion"], first["beforePosition"]), ("mark", 8, None))
        self.assertEqual((second["action"], second["beforeVersion"], second["version"]), ("move", 9, 10))
        self.assertEqual(second["beforePosition"], first["position"])
        self.assertEqual((second["beforeLocked"], second["locked"], second["reason"]), (False, True, None))
