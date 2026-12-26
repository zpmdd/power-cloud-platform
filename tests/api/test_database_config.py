"""隔离检查入口配置、参数绑定及缺配置时拒绝启动。"""
import os
import secrets
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services/api"))
import server
from database import settings
from database.dialect import bind
from domain import Problem


class DatabaseConfigTest(unittest.TestCase):
    def setUp(self):
        private = secrets.token_hex(20)
        self.env = {"POWER_DB_NAME": "fictional_demo", "POWER_DB_USER": secrets.token_hex(10),
                    "POWER_DB_PASSWORD": private}

    def test_missing_settings_have_no_sqlite_fallback(self):
        for bad in ({}, dict(self.env, POWER_DB_DRIVER="sqlite"), dict(self.env, POWER_DB_NAME=""),
                    dict(self.env, POWER_DB_PORT="0"), dict(self.env, POWER_DB_PORT="65536")):
            with patch.dict(os.environ, bad, clear=True), patch.object(server.sqlite3, "connect") as local:
                with self.assertRaises(Problem) as failure:
                    server.create_server()
                self.assertNotIn(self.env["POWER_DB_PASSWORD"], str(failure.exception))
                local.assert_not_called()

    def test_separate_credentials_and_redaction(self):
        with patch.dict(os.environ, self.env, clear=True):
            db = settings()
            self.assertEqual((db.driver, db.port), ("mysql", 3306))
            self.assertNotIn(self.env["POWER_DB_PASSWORD"], repr(db))
            self.assertNotIn(self.env["POWER_DB_USER"], repr(db))
            with self.assertRaises(Problem):
                settings(True)
            os.environ.update(POWER_DB_DRIVER="dm", POWER_ACCOUNT_NAME="fictional_identity",
                              POWER_ACCOUNT_USER=secrets.token_hex(12), POWER_ACCOUNT_PASSWORD=secrets.token_hex(20))
            self.assertEqual(settings(True).name, "FICTIONAL_IDENTITY")
            self.assertEqual(settings().port, 5236)
            os.environ["POWER_ACCOUNT_NAME"] = self.env["POWER_DB_NAME"]
            with self.assertRaises(Problem):
                server.create_server(accounts_path=settings(True))

    def test_named_and_positional_bindings(self):
        for mysql in (True, False):
            placeholder = "%s" if mysql else "?"
            query, args = bind("SELECT ':x?' FROM tasks WHERE station=:sid OR station=:sid", {"sid": "虚构"}, mysql)
            self.assertEqual(query.count(placeholder), 2 if mysql else 3)
            self.assertEqual(args, ("虚构", "虚构"))
            query, args = bind("SELECT * FROM tasks WHERE id=? AND station=?", ("'测试%?", "S1"), mysql)
            self.assertNotIn("测试", query)
            self.assertEqual(args, ("'测试%?", "S1"))
