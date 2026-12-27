"""仅使用内存中的虚构部门资料。"""
import json
import unittest

if __package__:
    from . import departments
else:
    from modules.organization import departments


class DepartmentColumnsTest(unittest.TestCase):
    def test_registration_and_sibling_order(self):
        parent = dict(id="DEMO-HQ", parentId=None, name="虚构中心", code="HQ", kind="中心", enabled=True)
        fields = dict(parentId=parent["id"], name="虚构资料组", code="TEAM", kind="班组", enabled=True)
        item = dict(id="DEMO-DV2", **fields)
        record = json.dumps(dict(created=True, before=None, after=item))
        at = "2026-01-06T09:12:34+08:00"
        data = dict(stationId="DEMO", version=2, departments=[parent, item])
        revised, tree = departments.propose(None, data, item, dict(fields, version=2, sort=0))
        self.assertEqual(tree, [parent, dict(item, sort=0)])
        self.assertEqual(departments._registered_at(record, revised["id"], at), at)
