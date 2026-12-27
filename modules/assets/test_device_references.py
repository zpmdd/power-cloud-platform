"""只用虚构内存条目核对单台引用计数，不读取业务库。"""
import unittest

from modules.assets.device_references import _configuration, _drills, _orders


class DeviceReferencesTest(unittest.TestCase):
    def test_direct_reference_counts(self):
        orders = [("a", "assigned", True), ("b", "submitted", False), ("b", "submitted", False),
                  ("c", "archived", False)]
        self.assertEqual(_orders(orders, "assigned"), dict(coverage="direct", active=1, archived=1, withdrawn=1))
        self.assertEqual(_orders([("d", "reported", True), ("e", "returned", False)], "reported"),
                         dict(coverage="direct", active=1, archived=0, withdrawn=1))

        here, other = dict(deviceId="demo-a"), dict(deviceId="demo-b")
        drills = [dict(id="first", status="pending", history=[here, here, other]),
                  dict(id="second", status="finished", history=[here, here])]
        self.assertEqual(_drills(drills, "demo-a"), dict(coverage="direct", active=1, archived=0, previousOnly=1))

        item = dict(inspectionObject=dict(kind="device", id="demo-a"))
        old = dict(id="standard", version=1, items=[item, item])
        updated = dict(old, version=2, items=[dict(inspectionObject=dict(kind="device", id="demo-b"))])
        stopped = dict(updated, version=3, referenceStopped=True)
        plan = dict(id="plan", enabled=True, bindings=[dict(id="standard", version=1)])
        removed = dict(plan, id="removed", removed=True)
        result = _configuration([[stopped, updated, old]], [[plan], [removed]], "demo-a")
        self.assertEqual(result["standards"], dict(coverage="direct", current=0, stopped=0, previousOnly=1))
        self.assertEqual(result["plans"], dict(coverage="direct", enabled=1, paused=0, removed=1,
                                              previousOnly=0, usingStopped=1))
