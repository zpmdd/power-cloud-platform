"""仅核对虚构电站参数的版本值。"""
import unittest

from modules.sites.parameters import revision


class ParameterTests(unittest.TestCase):
    def test_revision_carries_omitted_parameters(self):
        original = dict(address=None, actualMW=None, pvModuleCount=None)
        fields = dict(address="示例描述（虚构）", actualMW=18.125, pvModuleCount=22)
        current = revision(original, fields)
        self.assertEqual(current, fields)
        self.assertEqual(revision(current, {"version": 2, "ownerAlias": "示例（虚构）",
                                            "description": "演示档案", "status": "active"}), fields)
        updated = revision(current, {"address": None, "pvModuleCount": 0})
        self.assertEqual(updated, dict(address=None, actualMW=18.125, pvModuleCount=0))
        self.assertEqual(current, fields)
