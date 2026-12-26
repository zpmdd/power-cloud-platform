"""巡检方案目录与版本配置共用业务事务，演示数据仅限临时库。"""
import unittest
from urllib.parse import urlsplit

import testkit
import domain
import server


class PlanCatalogTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        with testkit.transaction(self.db):
            domain.initialize(self.db)

    def read(self, sid):
        return server.route(self.db, "GET", urlsplit(f"/api/stations/{sid}/plans"), "manager", {})

    def test_trimmed_unique_names_are_scoped_and_survive_startup(self):
        original = self.read("S1")
        with testkit.transaction(self.db):
            item = domain.register_plan(self.db, "S1", "  虚构例行检查 A  ")
            other = domain.register_plan(self.db, "S2", "虚构例行检查 A")
        self.assertNotEqual(item["id"], other["id"])
        self.assertEqual(item["name"], "虚构例行检查 A")
        for name in ("虚构例行检查 a", original[0]["name"]):
            with self.assertRaises(domain.Problem) as error, testkit.transaction(self.db):
                domain.register_plan(self.db, "S1", name)
            self.assertEqual(error.exception.status, 409)
        with testkit.transaction(self.db):
            domain.initialize(self.db)
        self.assertEqual(self.read("S1"), original + [item])
        self.assertEqual(self.read("S2"), domain.plans("S2") + [other])

    def test_invalid_or_cancelled_creation_leaves_no_name(self):
        for sid, name in (("S1", None), ("S1", " "), ("S1", "换\n行"),
                          ("S1", "测" * 81), ("S3", "虚构检查")):
            with self.assertRaises(domain.Problem) as error, testkit.transaction(self.db):
                domain.register_plan(self.db, sid, name)
            self.assertEqual(error.exception.status, 400)
        with self.assertRaises(domain.Problem), testkit.transaction(self.db):
            item = domain.register_plan(self.db, "S1", "虚构检查")
            self.assertIn(item, self.read("S1"))
            raise domain.Problem(400, "首版配置无效")
        self.assertEqual(self.read("S1"), domain.plans("S1"))
