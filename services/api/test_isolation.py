"""真实隔离实例验证，使用完全虚构的数据。"""
import os
import unittest
import testkit
from unittest.mock import patch

from database import OperationalError, session
from domain import Problem
from testkit import environment, fresh, module_db, read_only


class IsolationTest(unittest.TestCase):
    def test_no_development_fallback(self):
        with patch.dict(os.environ, {"POWER_DB_HOST": "invalid"}, clear=True):
            with self.assertRaisesRegex(RuntimeError, "isolated.py"):
                fresh(self)

    def test_only_new_databases_are_shared(self):
        first, second = fresh(self), fresh(self)
        self.assertNotEqual(first.name, second.name)
        with patch.dict(os.environ, {"POWER_ACCOUNT_HOST": "invalid", "POWER_DB_DRIVER": "dm",
                                     "POWER_RESTORE_PASSWORD": "unused"}):
            env = environment(first)
            self.assertEqual(env["POWER_DB_NAME"], first.name)
            self.assertNotIn("POWER_ACCOUNT_HOST", env)
            self.assertNotIn("POWER_DB_DRIVER", env)
            self.assertNotIn("POWER_TEST_MYSQL_PASSWORD", env)
            self.assertNotIn("POWER_RESTORE_PASSWORD", env)
            self.assertEqual(environment(first, second)["POWER_ACCOUNT_NAME"], second.name)
        db = module_db(self, first)
        db.execute("CREATE TABLE sample(id INTEGER PRIMARY KEY)")
        db.execute("INSERT INTO sample VALUES(1)")
        read_only(db)
        self.assertEqual(db.execute("SELECT id FROM sample").fetchone()[0], 1)
        with self.assertRaises(OperationalError):
            db.execute("DELETE FROM sample")
        replica = testkit.clone(self, first)
        with testkit.observe(replica) as copy:
            self.assertEqual(testkit.contents(db), testkit.contents(copy))
            with testkit.trace(copy) as statements:
                copy.execute("SELECT id FROM sample")
            self.assertEqual(statements, ["SELECT id FROM sample"])
            self.assertEqual(testkit.orphans(copy), [])
        with session(second, "identity", prepare=True) as other:
            self.assertNotIn("sample", other.tables())
        with self.assertRaises(Problem), session(second, "demo", prepare=True):
            self.fail("不得变更数据库用途")
