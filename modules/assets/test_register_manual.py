"""虚构手工台账的表单转换与隔离库修订回读。"""

import unittest

import domain
import testkit
from modules import assets
from modules.assets.register_manual import _validated, module_summary


class ManualRegisterTest(unittest.TestCase):
    def test_module_quantities(self):
        rows = [dict(type="组件", quantity=120), dict(type="组件支架", quantity=5),
                dict(type="组件", quantity=180)]
        self.assertEqual(module_summary(rows), dict(records=2, recorded=2, quantity=300))

    def test_module_quantity_pending(self):
        rows = [dict(type="组件", quantity=120), dict(type="组件", quantity=None, rated="3 kW")]
        self.assertEqual(module_summary(rows), dict(records=2, recorded=1, quantity=None))

    def test_manual_save_and_version_history(self):
        db = testkit.module_db(self)
        domain.initialize(db)
        assets.initialize(db)

        def call(method, body, *tail):
            return assets.handle(db, method, "S1", ["register", "manual", *tail], {}, "operator", body)

        form = dict(name="虚构设备甲", type="虚构主变", model="示例型号", manufacturer="虚构厂家",
                    organization="示例单位", bayCode="DEMO-A", assetCode="DEMO-01",
                    rated="20 MVA", quantity=2, runState="未登记")
        first = call("POST", form)
        mid = first["id"]
        latest = call("PUT", dict(form, version=first["version"], quantity=3, runState="在运"), mid)
        self.assertEqual(call("GET", {}), [latest])
        self.assertEqual(call("GET", {}, mid, "history"), [latest, first])
        self.assertEqual((latest["quantity"], first["quantity"]), (3, 2))

    def test_manual_revision(self):
        form = dict(name=" 虚构设备甲 ", type="虚构主变", model="示例型号", manufacturer="虚构厂家",
                    organization="示例单位", bayCode="DEMO-A", assetCode="DEMO-01",
                    rated="20 MVA", quantity=2, runState="未登记")
        first = dict(_validated(form), version=1)
        revision = _validated(dict(form, version=1, runState="在运", quantity=3), first)
        self.assertEqual(first["name"], "虚构设备甲")
        self.assertEqual((first["quantity"], first["runState"]), (2, "未登记"))
        self.assertEqual(revision, dict(form, name="虚构设备甲", runState="在运", quantity=3))
