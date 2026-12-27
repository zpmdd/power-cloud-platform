"""仅用虚构的内存档案核对留档字段和在册口径。"""

import json
import unittest

from modules.assets.register_manual import _by_status, _entry, _retirement_fields, module_summary


class ManualArchiveTest(unittest.TestCase):
    def test_latest_and_listed_modules(self):
        prior = dict(stationId="DEMO", id="M-" + "a" * 32, source="manual", role="operator",
                     version=2, at="2026-01-02T08:00:00+08:00", name="虚构组件甲", type="组件",
                     assetCode="DEMO-A", model="示例型号", manufacturer="虚构厂家", organization="虚构单位",
                     bayCode="DEMO-01", rated="500 W", quantity=16, runState="在运")
        original = prior.copy()
        fields = _retirement_fields(dict(version=2, reason=" 虚构更新换代 ", confirmed=True), prior)
        self.assertEqual(prior, original)
        self.assertEqual(fields, dict(original, retirement=dict(beforeVersion=2, reason="虚构更新换代")))

        at = "2026-01-03T09:00:00+08:00"
        archived = dict(fields, version=3, at=at)
        stopped = dict(prior, id="M-" + "b" * 32, name="虚构组件乙", assetCode="DEMO-B",
                       runState="停运", quantity=7)
        latest = [_entry("DEMO", prior["id"], 3, at, json.dumps(archived)), stopped]
        self.assertEqual(list(_by_status(latest, retired=True)), [archived])
        listed = list(_by_status(latest, retired=False))
        self.assertEqual(listed, [stopped])
        self.assertEqual(module_summary(listed), dict(records=1, recorded=1, quantity=7))
