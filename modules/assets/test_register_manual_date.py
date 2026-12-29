"""仅用虚构内存表单和 JSON 快照核对手工档案的逐版停运日期。"""

import json
import unittest

from modules.assets.register_manual import _entry, _validated


FORM = dict(name="虚构组件甲", type="组件", model="示例型号", manufacturer="虚构厂家",
            organization="虚构单位", bayCode="DEMO-A", assetCode="DEMO-01",
            rated="500 W", quantity=7, runState="停运")


def _read(fields, version):
    row = dict(fields, stationId="DEMO", id="M-" + "a" * 32, source="manual", role="operator",
               version=version, at=f"2026-03-0{version}T08:00:00+08:00")
    return _entry(row["stationId"], row["id"], version, row["at"], json.dumps(row))


class ManualDateTest(unittest.TestCase):
    def test_date_only_revision_and_return_to_service(self):
        first = _read(_validated(dict(FORM, stoppedOn="2024-02-29")), 1)
        revised = _read(_validated(dict(FORM, version=1, stoppedOn="2024-03-01"), first), 2)
        kept = _read(_validated(dict(FORM, version=2, quantity=8), revised), 3)
        running = _read(_validated(dict(FORM, version=3, quantity=8, runState="在运"), kept), 4)
        self.assertNotIn("stoppedOn", running)
        self.assertEqual([row["stoppedOn"] for row in (first, revised, kept)],
                         ["2024-02-29", "2024-03-01", "2024-03-01"])
        stopped = _validated(dict(FORM, version=4, quantity=8, stoppedOn="2026-03-05"), running)
        self.assertEqual(stopped["stoppedOn"], "2026-03-05")

    def test_legacy_snapshot_and_date_supplement(self):
        legacy = _read(FORM, 1)
        current = _read(_validated(dict(FORM, version=1, stoppedOn="2026-02-28"), legacy), 2)
        self.assertNotIn("stoppedOn", legacy)
        self.assertEqual(current["stoppedOn"], "2026-02-28")
