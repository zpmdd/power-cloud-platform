"""仅用虚构的内存资料核对接入设备单台说明。"""
import json
import unittest

from modules.assets import register_impact


class RegisterImpactTest(unittest.TestCase):
    def test_connected_registration(self):
        device = dict(stationId="demo", id="demo-unit", name="虚构设备甲")
        row = dict(stationId="demo", id="demo-unit", version=3, assetCode="DEMO-A",
                   operating=dict(runState="停运", quantity=1, rated=""), note="虚构登记备注")
        self.assertEqual(register_impact._registration(device, 3, json.dumps(row)), dict(
            source="connected", stationId="demo", deviceId="demo-unit", deviceName="虚构设备甲",
            assetCode="DEMO-A", registerVersion=3, runState="停运", readOnly=True, retirementSupported=False))

    def test_independent_position_versions(self):
        self.assertEqual(register_impact._position("demo", ("demo-A11", 4, 1, 1)), dict(
            coverage="direct", areaId="demo-A11", version=4, marked=True, locked=True))
        self.assertEqual(register_impact._position_record(None), dict(coverage="direct", present=False, version=0))
        self.assertEqual(register_impact._position("demo", ("demo-A2", 1, 0, 0)), dict(
            coverage="direct", areaId="demo-A2", version=1, marked=False, locked=False))
        self.assertEqual(register_impact._position_record((2,)), dict(coverage="direct", present=True, version=2))

    def test_plant_membership_versions(self):
        path = dict(kind="outgoing", lineName="虚构甲线")
        record = dict(action="release", beforeVersion=1, beforeTarget=path, target=None, reason="虚构历史说明")
        self.assertEqual(register_impact._assignment(None), dict(coverage="direct", version=0, state="unassigned"))
        self.assertEqual(register_impact._assignment((1, json.dumps(path))), dict(
            coverage="direct", version=1, state="assigned", kind="outgoing"))
        self.assertEqual(register_impact._assignment((2, json.dumps(record))), dict(
            coverage="direct", version=2, state="released"))
