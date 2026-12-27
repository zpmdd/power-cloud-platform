"""虚构类别和工单的内存展示与计数。"""

import unittest

from modules import defects
from modules.defects import categories


class CategoryDirectoryTest(unittest.TestCase):
    def test_removal_preserves_confirmed_category_and_previous_status(self):
        for enabled in (True, False):
            original = dict(id="sample", name="虚构分类", deviceType="虚构设备", limitHours=4,
                            enabled=enabled, version=2)
            current = original.copy()
            confirmation = dict(original, stationId="example", confirmed=True, reason=" 虚构分类整理 ")
            fields = categories._removal_fields("example", "sample", current, confirmation)
            self.assertEqual(fields, dict(original, version=3, enabled=False, action="remove",
                                          reason="虚构分类整理"))
            self.assertEqual(current, original)

    def test_current_directory_keeps_disabled_items(self):
        active = dict(id="sample-a", name="虚构甲类", deviceType="虚构设备", limitHours=3,
                      enabled=True, version=1)
        disabled = dict(active, id="sample-b", name="虚构乙类", enabled=False, version=2)
        removed = dict(disabled, id="sample-c", name="虚构丙类", version=3, action="remove",
                       reason="虚构分类整理", role="operator", at="2026-01-02T09:00:00+08:00")
        latest = [dict(active, action="create"), dict(disabled, action="update"), removed]
        self.assertEqual(categories._listed(latest), [active, disabled])
        self.assertEqual((removed["name"], removed["limitHours"], removed["version"]), ("虚构丙类", 3, 3))

    def test_ticket_counts_keep_original_category(self):
        first = dict(id="sample-1", categoryId="sample-c", categoryName="虚构原名", status="archived",
                     deviceId="sample-device", deviceType="虚构设备", shutdown=False,
                     elapsedSeconds=600, recoverySeconds=None)
        later = dict(first, id="sample-2", categoryName="虚构丙类", status="reported", elapsedSeconds=None)
        stats = defects._stats("example", [first, later])
        self.assertEqual(stats["byCategory"], {"sample-c": 2})
        self.assertEqual((stats["total"], stats["open"], stats["byStatus"]["archived"]), (2, 1, 1))
        self.assertEqual((first["categoryName"], later["categoryName"]), ("虚构原名", "虚构丙类"))
