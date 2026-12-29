"""仅用虚构的内存登记资料核对停运日期和逐版继承。"""

import json
import unittest

from modules.assets.register import _revision


FORM = dict(version=1, assetCode="DEMO-A", commissionedAt="2023-03-01",
            registeredAt="2023-03-02", organization="虚构单位", note="")
STOPPED = dict(rated="20 MVA", quantity=2, runState="停运")


class OperatingDateTest(unittest.TestCase):
    def test_date_revision_and_return_to_service(self):
        first = dict(FORM, stationId="demo", id="demo-device")
        stopped = dict(STOPPED, stoppedOn="2024-02-29")
        row = _revision(first, dict(FORM, operating=stopped))
        self.assertEqual(row, dict(first, operating=stopped))

        current = dict(row, version=2)
        corrected = dict(STOPPED, stoppedOn="2024-03-01")
        change = _revision(current, dict(FORM, version=2, operating=corrected))
        self.assertNotEqual(change, current)
        self.assertEqual(change, dict(current, operating=corrected))

        # 旧三键表单只改数量，随后仅改基础资料，最后回到在运。
        kept = _revision(dict(change, version=3), dict(FORM, version=3, operating=dict(STOPPED, quantity=3)))
        base = _revision(dict(kept, version=4), dict(FORM, version=4, note="虚构备注"))
        running = dict(STOPPED, quantity=3, runState="在运")
        latest = _revision(dict(base, version=5), dict(FORM, version=5, note="虚构备注", operating=running))
        self.assertEqual(latest["operating"], running)
        self.assertEqual(current["operating"], stopped)
        self.assertEqual(change["operating"], corrected)
        self.assertEqual(kept["operating"], dict(corrected, quantity=3))
        self.assertEqual(base["operating"], kept["operating"])

    def test_legacy_group_preserved_then_dated(self):
        old = dict(FORM, stationId="demo", id="demo-device", version=2, operating=dict(STOPPED))
        fields = dict(FORM, version=2, note="虚构备注")
        base = _revision(old, fields)
        dated = dict(STOPPED, stoppedOn="2025-03-10")
        change = _revision(dict(base, version=3), dict(fields, version=3, operating=dated))
        self.assertEqual(change["operating"], dated)
        self.assertEqual(json.loads(json.dumps(base))["operating"], STOPPED)
        self.assertEqual(old["operating"], STOPPED)
