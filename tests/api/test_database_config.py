"""隔离检查入口配置、参数绑定及缺配置时拒绝启动。"""
import os
import secrets
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services/api"))
import server
from database import Error, IntegrityError, OperationalError, connect, session, settings
from database.dialect import bind
from domain import Problem
from identity import AccountDirectory, Identity


class DatabaseConfigTest(unittest.TestCase):
    def setUp(self):
        private = secrets.token_hex(20)
        self.env = {"POWER_DB_NAME": "fictional_demo", "POWER_DB_USER": secrets.token_hex(10),
                    "POWER_DB_PASSWORD": private}

    def test_missing_settings_never_connect(self):
        for bad in ({}, dict(self.env, POWER_DB_DRIVER="unknown"), dict(self.env, POWER_DB_NAME=""),
                    dict(self.env, POWER_DB_PORT="0"), dict(self.env, POWER_DB_PORT="65536"),
                    dict(self.env, POWER_DB_HOST=" ")):
            with patch.dict(os.environ, bad, clear=True), patch("database.connect") as driver:
                with self.assertRaises(Problem) as failure:
                    server.create_server()
                self.assertNotIn(self.env["POWER_DB_PASSWORD"], str(failure.exception))
                driver.assert_not_called()

    def test_only_database_objects_and_recognized_purposes(self):
        invalid = Path("fictional")
        with patch.dict(os.environ, self.env, clear=True):
            config = settings()
            for call in (lambda: server.create_server(invalid),
                         lambda: server.create_server(config, accounts_path=invalid),
                         lambda: Identity(invalid), lambda: AccountDirectory(invalid),
                         lambda: connect(invalid)):
                with self.assertRaises(Problem) as failure:
                    call()
                self.assertEqual(failure.exception.status, 400)
            with patch("database.connect") as driver, self.assertRaises(Problem), session(config, "unknown"):
                self.fail("不允许未知用途")
            driver.assert_not_called()
        self.assertTrue(issubclass(IntegrityError, Error))
        self.assertTrue(issubclass(OperationalError, Error))

    def test_missing_driver_fails_closed(self):
        for driver in ("mysql", "dm"):
            with patch.dict(os.environ, dict(self.env, POWER_DB_DRIVER=driver), clear=True), \
                    patch.dict(sys.modules, {"pymysql": None, "dmPython": None}):
                with self.assertRaises(Problem) as failure:
                    connect(settings())
                self.assertEqual(failure.exception.status, 503)
                self.assertNotIn(self.env["POWER_DB_PASSWORD"], str(failure.exception))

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
