"""只在隔离的虚构业务库上演练培训原图恢复核对。"""
import io
import sqlite3
import unittest
from contextlib import closing, redirect_stderr, redirect_stdout
from hashlib import sha256
from pathlib import Path

import check_training_restore as audit
from identity import test_business
from modules.evidence.test_evidence import jpeg, png, upload


class TrainingRestoreTest(unittest.TestCase):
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

    def copy(self, source, statement=None, args=()):
        target = source.with_name("独立恢复件 #1.sqlite")
        with closing(sqlite3.connect(source)) as before, closing(sqlite3.connect(target)) as after:
            before.backup(after)
            if statement:
                with after:
                    after.execute(statement, args)
        return target

    def run_audit(self, left, right, status):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            self.assertEqual(audit.main([str(left), str(right)]), status)
        report = out.getvalue()
        for hidden in (str(left), str(right), "虚构色块", "S1-T1106"):
            self.assertNotIn(hidden, report)
        return report

    def test_real_http_restore_and_missing_tail(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                source = self.original(demo)
                target = self.copy(source)
                before = {p: sha256(p.read_bytes()).digest() for p in source.parent.iterdir()}
                self.assertIn("原图 3 张", self.run_audit(source, target, 0))
                self.assertEqual(before, {p: sha256(p.read_bytes()).digest() for p in source.parent.iterdir()})
                self.copy(source, "DELETE FROM training_photos WHERE position=3")
                self.assertIn("基准 3，恢复件 2", self.run_audit(source, target, 1))
                self.copy(source, "DELETE FROM training_photos WHERE position=2")
                self.assertIn("次序", self.run_audit(source, target, 1))
                self.copy(source, "DELETE FROM training_photos")
                self.assertIn("整轮", self.run_audit(source, target, 1))
                self.copy(source, "DELETE FROM activity_records WHERE resource='training'")
                self.assertIn("站内操作", self.run_audit(source, target, 1))
                self.copy(source, "UPDATE activity_records SET at='2026-01-01' WHERE resource='training'")
                self.assertIn("培训操作内容", self.run_audit(source, target, 1))
                self.copy(source, "UPDATE training_records SET attendees=4 WHERE id='S1-T1106'")
                self.assertIn("培训记录内容", self.run_audit(source, target, 1))
                other = png(pixels=b"\x00\x7f\x16\xc9")
                self.copy(source, "UPDATE training_photos SET content=? WHERE position=1", (other,))
                self.assertIn("内容校验", self.run_audit(source, target, 1))
                # 即使恢复件内部结构和摘要均匹配，仍必须与基准逐图相同。
                self.copy(source, "UPDATE training_photos SET content=?,sha256=? WHERE position=1",
                          (other, sha256(other).hexdigest()))
                self.assertIn("原图与清单内容", self.run_audit(source, target, 1))

    def test_disallow_same_file_missing_file_mixed_modes_and_active_copy(self):
        source = self.original(False)
        target = self.copy(source)
        self.assertIn("独立恢复件", self.run_audit(source, source, 1))
        self.assertIn("账号库", self.run_audit(self.accounts, target, 1))
        missing = target.with_name("未创建.sqlite")
        self.run_audit(source, missing, 1)
        self.assertFalse(missing.exists())
        other = self.original(True)
        self.assertIn("模式", self.run_audit(other, target, 1))
        for suffix in ("-wal", "-shm", "-journal"):
            extra = Path(str(target) + suffix)
            extra.touch()
            self.assertIn("伴随文件", self.run_audit(source, target, 1))
            extra.unlink()

    def test_pre_photo_backup_requires_upgraded_copy(self):
        with self.service(demo=True):
            pass
        upgraded = self.copy(self.demo)
        with closing(sqlite3.connect(self.demo)) as db, db:
            db.execute("DROP TABLE training_photos")
        self.assertIn("原图 0 张", self.run_audit(self.demo, upgraded, 0))
        self.assertIn("恢复件缺少", self.run_audit(upgraded, self.demo, 1))
