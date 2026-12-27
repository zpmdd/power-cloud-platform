"""仅核对虚构手工台账的正常表单转换，不连接数据库。"""

import unittest

from modules.assets.register_manual import _validated


class ManualRegisterTest(unittest.TestCase):
    def test_manual_revision(self):
        form = dict(name=" 虚构设备甲 ", type="虚构主变", model="示例型号", manufacturer="虚构厂家",
                    organization="示例单位", bayCode="DEMO-A", assetCode="DEMO-01",
                    rated="20 MVA", quantity=2, runState="未登记")
        first = dict(_validated(form), version=1)
        revision = _validated(dict(form, version=1, runState="在运", quantity=3), first)
        self.assertEqual(first["name"], "虚构设备甲")
        self.assertEqual((first["quantity"], first["runState"]), (2, "未登记"))
        self.assertEqual(revision, dict(form, name="虚构设备甲", runState="在运", quantity=3))
