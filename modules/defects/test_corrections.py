"""仅用虚构的内存原单核对订正前后值。"""

import json
import unittest

from modules.defects import corrections


class CorrectionTest(unittest.TestCase):
    def test_original_and_next_revision(self):
        at = "2026-01-10T09:00:00+08:00"
        item = dict(status="reported", version=1, reportedAt=at, description="虚构设备告警",
                    location="虚构位置甲", deviceId="example-device", categoryId="example-category")
        first = dict(version=1, action="report", role="operator", status="reported",
                     at=at, note=item["description"])
        self.assertTrue(corrections.eligible(item, [first]))

        change, reason = corrections.prepare(item, dict(
            description=" 虚构设备间歇告警 ", location="虚构位置乙", reason=" 补明虚构现象和位置 "))
        event = dict(version=2, action="correct", role="operator", status="reported",
                     at="2026-01-10T09:05:00+08:00", note=reason, snapshot=json.dumps(change))
        corrections.attach(event)
        self.assertEqual(event["note"], "补明虚构现象和位置")
        self.assertEqual(event["correction"]["before"], dict(description=first["note"], location="虚构位置甲"))
        self.assertEqual(event["correction"]["after"], dict(description="虚构设备间歇告警", location="虚构位置乙"))
        current = dict(item, version=2, **change["after"])
        self.assertTrue(corrections.eligible(current, [first, event]))
        next_change, _ = corrections.prepare(current, dict(description=current["description"],
                                                          location="虚构位置丙", reason="细化虚构位置"))
        self.assertEqual(next_change["before"], change["after"])
        self.assertEqual(first["note"], "虚构设备告警")
