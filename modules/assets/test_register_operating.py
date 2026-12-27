"""虚构接入设备的台账运行资料与原七列样表。"""

import unittest

from modules.assets import register


class RegisterOperatingTest(unittest.TestCase):
    def test_revision_and_seven_column_preview(self):
        form = dict(version=1, assetCode="SAMPLE-A", commissionedAt="2025-05-01",
                    registeredAt=None, organization="虚构单位", note="")
        old = dict(form, stationId="sample", id="device-a")
        values = dict(rated="20 MVA", quantity=2, runState="检修")
        updated = register._revision(old, dict(form, operating=values))
        self.assertEqual(updated, dict(old, operating=values))
        self.assertNotIn("operating", old)

        current = dict(updated, version=2)
        cells = ["device-a", "2", "SAMPLE-A", "2025-05-01", "", "虚构单位", "虚构备注"]
        report, changes = register._inspect({current["id"]: current}, [(2, cells)])
        self.assertEqual(report[0]["nextVersion"], 3)
        self.assertEqual(changes, [(2, dict(current, note="虚构备注"))])
