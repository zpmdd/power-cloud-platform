"""虚构内存单据的首报、订正与只读展示。"""

import json
import unittest

from modules import defects
from modules.defects import corrections, withdrawals


class WithdrawalDisplayTest(unittest.TestCase):
    def test_preserved_report_and_revision(self):
        at = "2026-02-01T10:00:00+08:00"
        original = dict(stationId="example", id="sample", version=1, status="reported", reportedAt=at,
                        deviceId="example-device", categoryId="example-category", lostKwh=6,
                        description="虚构设备告警", location="虚构位置甲")
        first = dict(version=1, action="report", role="operator", status="reported", at=at,
                     note=original["description"])
        self.assertTrue(corrections.eligible(original, [first]))
        edited = dict(original, version=2, location="虚构位置乙")
        revision = dict(version=2, action="correct", role="operator", status="reported",
                        at="2026-02-01T10:05:00+08:00", note="订正虚构位置",
                        correction=dict(before=corrections.fields(original), after=corrections.fields(edited)))
        self.assertTrue(corrections.eligible(edited, [first, revision]))
        marker = withdrawals.summary(dict(version=3, at="2026-02-01T10:10:00+08:00",
                                          role="operator", note="虚构重复报缺"))
        self.assertEqual(marker, dict(version=3, previousVersion=2, role="operator",
                                     at="2026-02-01T10:10:00+08:00", reason="虚构重复报缺"))
        self.assertEqual(withdrawals._before(json.dumps(edited), "example", "sample", marker["version"]), edited)

    def test_effective_list_counts_current_versions(self):
        item = dict(status="reported", deviceType="虚构设备", deviceId="example-device",
                    categoryId="example-category", shutdown=False, elapsedSeconds=None, recoverySeconds=None)
        effective = [dict(item, id="first", version=1), dict(item, id="edited", version=2)]
        stats = defects._stats("example", effective)
        self.assertEqual((stats["total"], stats["open"], stats["byRecovery"]["unknown"]), (2, 2, 2))
        self.assertEqual(stats["byStatus"], dict(reported=2, submitted=0, returned=0, archived=0))
