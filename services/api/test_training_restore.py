"""只在隔离的虚构业务库上演练培训原图恢复核对。"""
import base64
import io
import os
import struct
import unittest
import zlib
from contextlib import closing, redirect_stderr, redirect_stdout
from dataclasses import replace
from hashlib import sha256
from unittest.mock import patch

import check_training_restore as audit
import testkit
from database import Connection, OperationalError, connect
from identity import test_business


def chunk(kind, content):
    return (struct.pack(">I", len(content)) + kind + content +
            struct.pack(">I", zlib.crc32(kind + content)))


def png(size=None, pixels=b"\0\x19\x74\xbd"):
    header = chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
    image = b"\x89PNG\r\n\x1a\n" + header + chunk(b"IDAT", zlib.compress(pixels))
    end = chunk(b"IEND", b"")
    if size is not None:
        # 用有效的说明块精确控制文件大小。
        padding = size - len(image) - len(end) - 12
        image += chunk(b"tEXt", b"Sample\0".ljust(padding, b"x"))
    return image + end


def jpeg():
    def segment(tag, data):
        return b"\xff" + bytes([tag]) + struct.pack(">H", len(data) + 2) + data

    # 1×1 灰色色块，直流差为零，交流系数全零。
    table = b"\x01" + bytes(16)
    data = b"\xff\xd8" + segment(0xDB, b"\0" + bytes([1]) * 64)
    data += segment(0xC0, bytes([8, 0, 1, 0, 1, 1, 1, 17, 0]))
    data += segment(0xC4, b"\0" + table + b"\x10" + table)
    data += segment(0xDA, bytes([1, 1, 0, 0, 63, 0])) + b"\x3f"
    return data + b"\xff\xd9"


def upload(data, kind="png"):
    encoded = base64.b64encode(data).decode("ascii")
    return dict(name=f"虚构色块.{kind}", dataUrl=f"data:image/{kind};base64,{encoded}")


def pair(left, right):
    env = {k: v for k, v in testkit.environment(left).items() if not k.startswith("POWER_RESTORE_")}
    for key in ("name", "user", "password"):
        env["POWER_RESTORE_" + key.upper()] = getattr(right, key)
    if right.host != left.host:
        env["POWER_RESTORE_HOST"] = right.host
    if right.port != left.port:
        env["POWER_RESTORE_PORT"] = str(right.port)
    return env


def state(*configs):
    result = []
    for config in configs:
        with audit.snapshot(config) as (db, mode, _):
            result.append((mode, sha256(repr(sorted(testkit.contents(db).items())).encode()).digest()))
    return result


def backup(self, source, statement=None, values=()):
    # 每组同损反例最多保留两份独立副本，下一组从未损的原件重新开始。
    if source in (self.demo, self.business):
        if hasattr(self, "copies"):
            self.copies.doCleanups()
        self.copies = unittest.TestCase()
        self.addCleanup(self.copies.doCleanups)
    target = testkit.clone(self.copies, source)
    if statement:
        with closing(connect(target)) as raw, closing(raw.cursor()) as cursor:
            # 仅向本轮临时恢复件注入孤儿记录，连接随后销毁。
            cursor.execute("SET FOREIGN_KEY_CHECKS=0")
            cursor.execute(statement.replace("?", "%s"), values)
            if statement.startswith(("UPDATE", "DELETE")):
                self.assertGreater(cursor.rowcount, 0)
            raw.commit()
    return target


class TrainingRestoreTest(unittest.TestCase):
    copy = backup
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def original(self, demo):
        with self.service(demo=demo):
            path = "/stations/S1/training/records/S1-T1106/photos"
            selected = [upload(png()), upload(png(pixels=b"\x00\x21\x8b\x94")), upload(jpeg(), "jpeg")]
            result = self.request("operator", path, dict(version=1, photos=selected))
            first, second, _ = result["photos"]
            self.assertEqual((first["name"], first["size"]), (second["name"], second["size"]))
            self.assertNotEqual(first["sha256"], second["sha256"])
        return self.demo if demo else self.business

    def run_audit(self, left, right, status):
        out = io.StringIO()
        with patch.dict(os.environ, pair(left, right), clear=True), redirect_stdout(out), redirect_stderr(out):
            self.assertEqual(audit.main([]), status, out.getvalue())
        report = out.getvalue()
        for hidden in (left.name, right.name, left.password, right.password, "虚构色块", "S1-T1106"):
            self.assertFalse(hidden in report)
        return report

    def test_real_http_restore_and_missing_tail(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                source = self.original(demo)
                target = self.copy(source)
                before = state(source, target)
                self.assertIn("原图 3 张", self.run_audit(source, target, 0))
                self.assertEqual(before, state(source, target))
                target = self.copy(source, "DELETE FROM training_photos WHERE position=3")
                self.assertIn("基准 3，恢复件 2", self.run_audit(source, target, 1))
                target = self.copy(source, "DELETE FROM training_photos WHERE position=2")
                self.assertIn("次序", self.run_audit(source, target, 1))
                target = self.copy(source, "DELETE FROM training_photos")
                self.assertIn("整轮", self.run_audit(source, target, 1))
                target = self.copy(source, "DELETE FROM activity_records WHERE resource='training'")
                self.assertIn("站内操作", self.run_audit(source, target, 1))
                target = self.copy(source, "UPDATE activity_records SET at='2026-01-01' WHERE resource='training'")
                self.assertIn("培训操作内容", self.run_audit(source, target, 1))
                target = self.copy(source, "UPDATE training_records SET attendees=4 WHERE id='S1-T1106'")
                self.assertIn("培训记录内容", self.run_audit(source, target, 1))
                other = png(pixels=b"\x00\x7f\x16\xc9")
                target = self.copy(source, "UPDATE training_photos SET content=? WHERE position=1", (other,))
                self.assertIn("内容校验", self.run_audit(source, target, 1))
                # 即使恢复件内部结构和摘要均匹配，仍必须与基准逐图相同。
                target = self.copy(source, "UPDATE training_photos SET content=?,sha256=? WHERE position=1",
                                   (other, sha256(other).hexdigest()))
                self.assertIn("原图与清单内容", self.run_audit(source, target, 1))

    def test_same_database_alias_empty_identity_mixed_mode_and_read_only(self):
        source = self.original(False)
        target = self.copy(source)
        self.assertIn("独立恢复件", self.run_audit(source, source, 1))
        self.assertIn("独立恢复件", self.run_audit(source, replace(source, host="localhost"), 1))
        self.assertIn("账号库", self.run_audit(self.accounts, target, 1))
        self.assertIn("模式", self.run_audit(self.original(True), target, 1))
        empty = testkit.fresh(self)
        self.assertIn("用途标记", self.run_audit(source, empty, 1))
        with closing(connect(empty)) as raw:
            self.assertEqual(Connection(raw, empty).tables(), set())
        with audit.snapshot(source) as (db, mode, names):
            self.assertIs(mode, True)
            self.assertNotIn("pc_storage", names)
            with self.assertRaises(OperationalError):
                db.execute("DELETE FROM daily")

    def test_restore_requires_own_credentials_before_connecting(self):
        for key in ("NAME", "USER", "PASSWORD"):
            env = pair(self.demo, self.business)
            del env["POWER_RESTORE_" + key]
            with patch.dict(os.environ, env, clear=True), self.assertRaises(audit.Mismatch):
                audit.configured_pair()

    def test_target_driver_and_port_validation(self):
        for key, value in (("DRIVER", "dm"), ("PORT", "0"), ("NAME", ""), ("HOST", " ")):
            env = pair(self.demo, self.business)
            env["POWER_RESTORE_" + key] = value
            with patch.dict(os.environ, env, clear=True), self.assertRaises(audit.Mismatch):
                audit.configured_pair()

    def test_pre_photo_backup_requires_upgraded_copy(self):
        with self.service(demo=True):
            pass
        upgraded = self.copy(self.demo)
        with closing(connect(self.demo)) as raw, closing(raw.cursor()) as db:
            db.execute("DROP TABLE training_photos")
        self.assertIn("原图 0 张", self.run_audit(self.demo, upgraded, 0))
        self.assertIn("恢复件缺少", self.run_audit(upgraded, self.demo, 1))
