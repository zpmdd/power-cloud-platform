"""只在隔离的虚构业务副本上测试同版恢复核对。"""
import io
import json
import os
import subprocess
import sys
import unittest
from contextlib import closing, redirect_stderr, redirect_stdout
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import check_business_restore as audit
import testkit
from changes import record_changes
from database import Connection, connect, session
from identity import test_business
from modules import training
from server import create_server
from test_training_restore import backup, pair, png, state, upload


class BusinessRestoreTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request
    backup = backup

    def compare(self, left, right, status, message):
        output = io.StringIO()
        with patch.dict(os.environ, pair(left, right), clear=True), redirect_stdout(output), redirect_stderr(output):
            self.assertEqual(audit.main([]), status, output.getvalue())
        text = output.getvalue()
        self.assertIn(message, text)
        for hidden in (left.name, right.name, left.password, right.password, "虚构月检", "虚构申报", "S1-PP1", "S1-T1106", "S1-D1", "虚构资料",
                       "虚构持证人", "虚构二部", "DEMO-CERT"):
            self.assertFalse(hidden in text)

    def test_http_receipts_reviews_photos_and_restart(self):
        base = "/stations/S1/"
        for demo in (True, False):
            with self.service(demo=demo):
                requests = base + "production/requests"
                applications = [self.request("operator", requests, dict(
                    planId=plan, planVersion=1, requestId="apply-" + plan,
                    startDate="2026-11-19", endDate="2026-11-21", note="虚构申报",
                )) for plan in ("S1-PP1", "S1-PP2")]
                batch = dict(action="approve", note="虚构通过", requestId="test-pair",
                             items=[dict(id=row["id"], version=1) for row in applications])
                receipt = self.request("reviewer", requests + "/review", batch)
                self.assertEqual(self.request("reviewer", requests + "/review", batch), receipt)
                original = self.request("operator", base + "checklists/form?month=2026-10")
                self.request("reviewer", base + "checklists/reports/" + original["id"] + "/review",
                             dict(action="return", version=0, note="虚构月检", requestId=uuid4().hex,
                                  sourceDigest=original["review"]["sourceDigest"], reportVersion=original["version"]))
                self.request("operator", base + "training/records/S1-T1106/photos",
                             dict(version=1, photos=[upload(png())]))
                self.request("operator", base + "assets/register/S1-D1/attachments",
                             dict(upload(png()), version=0, registerVersion=1, requestId=uuid4().hex))

            source = self.demo if demo else self.business
            target = self.backup(source)
            with create_server(target, accounts_path=None if demo else self.accounts):
                pass

            before = state(source, target)
            self.compare(source, target, 0, "结构和内容一致")
            self.assertEqual(before, state(source, target))
            for change, label in (
                ("DELETE FROM production_approval_batches", "production_approval_batches"),
                ("UPDATE production_approval_batches SET response=replace(response,'S1-PP2','S1-PP1')",
                 "production_approval_batches"),
                ("UPDATE checklists_reviews SET note='虚构复核'", "checklists_reviews"),
                ("UPDATE training_photos SET content=REPEAT(CHAR(0),LENGTH(content))", "training_photos"),
                ("UPDATE training_photos SET recordId='none'", "外键"),
                ("UPDATE assets_register_attachments SET content=REPEAT(CHAR(0),LENGTH(content))",
                 "assets_register_attachments"),
                ("UPDATE assets_register_attachments SET registerVersion=99", "外键"),
                ("ALTER TABLE activity_records AUTO_INCREMENT=9999", "自增位置"),
                ("DELETE FROM activity_records", "activity_records"),
                ("UPDATE daily SET kwh=kwh+1 WHERE station='S2' AND day='2026-11-01'", "daily"),
            ):
                with self.subTest(demo=demo, table=label):
                    self.compare(source, self.backup(source, change), 1, label)

    def test_inspection_history_and_form_checked_even_on_identical_copies(self):
        for demo in (True, False):
            with self.service(demo=demo):
                path = test_business.TASKS
                self.request("operator", path, {"planId": "S1-P1"})  # 合法的旧文字单
                form = self.request("operator", path, {"planId": "S1-P1", "planVersion": 1})
                submitted = self.request("operator", f"{path}/{form['id']}/actions", dict(
                    action="submit", version=1, note="虚构核对",
                    answers=test_business.answers(form["inspectionItems"], False)))
            source = self.demo if demo else self.business
            self.compare(source, self.backup(source), 0, "结构和内容一致")
            for changes, reason in (({"status": "archived"}, "巡检工单流转"),
                                    ({"version": 3}, "巡检工单流转"),
                                    ({"history": []}, "巡检工单流转"),
                                    ({"stationId": "S2"}, "巡检工单流转"),
                                    ({"inspectionItems": []}, "巡检项目"),
                                    ({"answers": []}, "巡检项目")):
                with self.subTest(demo=demo, field=next(iter(changes))):
                    left = self.backup(source, "UPDATE tasks SET data=? WHERE station='S1' AND id=?",
                                       (json.dumps(dict(submitted, **changes)), form["id"]))
                    right = self.backup(left)
                    self.compare(left, right, 1, reason)

    def test_inspection_photos_must_match_even_when_both_copies_are_identical(self):
        for demo in (True, False):
            with self.service(demo=demo):
                task = self.request("operator", test_business.TASKS, {"planId": "S1-P1"})
                path = f"{test_business.TASKS}/{task['id']}/actions"
                for version in (1, 3):
                    if version == 3:
                        self.request("reviewer", path, dict(version=2, action="return", note="虚构补录"))
                    self.request("operator", path, dict(version=version, action="submit",
                                 note="虚构核对", photos=[upload(png(200))]))
                self.request("reviewer", path, dict(version=4, action="archive", note="虚构归档"))
            source = self.demo if demo else self.business
            self.compare(source, self.backup(source), 0, "结构和内容一致")
            for change, values in (
                ("DELETE FROM evidence_photos WHERE version=2", ()),
                ("DELETE FROM evidence_photos WHERE version=4", ()),
                ("UPDATE evidence_photos SET content=? WHERE version=4", (png(200, b"\\0abc"),)),
                ("UPDATE evidence_photos SET version=3 WHERE version=2", ()),
                ("UPDATE evidence_photos SET mime='image/jpeg'", ()),
                ("DELETE FROM tasks WHERE id=?", (task["id"],)),
            ):
                with self.subTest(demo=demo, change=change):
                    left = self.backup(source, change, values)
                    right = self.backup(left)
                    self.compare(left, right, 1, "巡检照片")

    def test_supplemented_loss_survives_restart_and_mismatched_pairs_block_restore(self):
        for demo, database in ((True, self.demo), (False, self.business)):
            path = "/stations/S1/defects"
            with self.service(demo=demo):
                row = self.request("operator", path, dict(deviceId="S1-D1", categoryId="INV-TEMP",
                                                          description="虚构待核缺陷"))
                order = f"{path}/{row['id']}"
                submitted = self.request("operator", order + "/actions", dict(
                    version=1, action="submit", note="虚构复核", proposedLostKwh=0, photos=[upload(png(200))]))
                self.assertIsNone(submitted["lostKwh"])
                self.request("reviewer", order + "/actions", dict(version=2, action="archive"), 409)
                self.request("reviewer", order + "/actions", dict(version=2, action="return", note="虚构退回"))
                self.request("operator", order + "/actions", dict(
                    version=3, action="submit", note="虚构修订", proposedLostKwh=3))
                self.request("reviewer", order + "/actions",
                             dict(version=4, action="archive", confirmLostKwh=0), 409)
                done = self.request("reviewer", order + "/actions",
                                    dict(version=4, action="archive", confirmLostKwh=3))
            with self.service(demo=demo):
                self.assertEqual(self.request("operator", order), done)
                self.assertEqual(done["lostKwh"], 3)
                self.assertEqual(done["history"][1]["proposedLostKwh"], 0)
                self.assertEqual(done["history"][-1]["confirmedLostKwh"], 3)
                self.assertEqual(len(done["history"][1]["photos"]), 1)
            self.compare(database, self.backup(database), 0, "结构和内容一致")
            for change in ("DELETE FROM defects_loss_entries",
                           "DELETE FROM defects_loss_entries WHERE version=2",
                           "UPDATE defects_loss_entries SET kwh=8 WHERE version=2",
                           "DELETE FROM defects_loss_entries WHERE version>=4",
                           "UPDATE defects_loss_entries SET kwh=8 WHERE version>=4",
                           "DELETE FROM defects_loss_receipts WHERE version=2",
                           "UPDATE defects_loss_receipts SET kwh=9 WHERE version>=4",
                           "DELETE FROM defects_loss_entries WHERE version=5",
                           "DELETE FROM defects_loss_entries WHERE version=4",
                           "UPDATE defects_loss_entries SET kwh=2 WHERE version=4",
                           "UPDATE defects_loss_entries SET version=3 WHERE version=2",
                           "UPDATE defects_records SET lostKwh=3 WHERE version=5"):
                with self.subTest(demo=demo, change=change):
                    left = self.backup(database, change)
                    right = self.backup(left)
                    self.compare(left, right, 1, "消缺补报损失")

    def test_defect_photo_gaps_and_lost_round_before_sealing(self):
        with self.service(demo=True):
            path = "/stations/S1/defects"
            case = self.request("operator", path)[0]
            self.request("operator", f"{path}/{case['id']}/actions",
                         dict(version=case["version"], action="progress", note="虚构附图",
                              photos=[upload(png(200)), upload(png(300))]))
        self.compare(self.demo, self.backup(self.demo), 0, "结构和内容一致")
        for change, values in (
            ("DELETE FROM defects_photos WHERE position=1", ()),
            ("DELETE FROM defects_photos WHERE position=2", ()),
            ("DELETE FROM defects_photos", ()),
            ("UPDATE defects_photos SET content=REPEAT(CHAR(0),LENGTH(content))", ()),
            ("UPDATE defects_photos SET content=? WHERE position=1", (png(200, b"\\0abc"),)),
            ("DELETE FROM defects_photo_rounds", ()),
        ):
            with self.subTest(change=change):
                left = self.backup(self.demo, change, values)
                right = self.backup(left)
                self.compare(left, right, 1, "消缺附图")

    def test_order_statistics_and_purpose_marker(self):
        with create_server(self.demo):
            pass
        target = self.backup(self.demo)
        with closing(connect(target)) as raw, closing(raw.cursor()) as cursor:
            cursor.execute("CREATE TEMPORARY TABLE reordered AS SELECT * FROM daily ORDER BY station DESC, day DESC")
            cursor.execute("DELETE FROM daily")
            cursor.execute("INSERT INTO daily SELECT * FROM reordered")
            cursor.execute("ANALYZE TABLE daily")
            raw.commit()
        self.compare(self.demo, target, 0, "结构和内容一致")
        self.compare(self.demo, self.backup(self.demo, "UPDATE equipment_records SET pc_order=pc_order+1000"),
                     1, "equipment_records")
        self.compare(self.demo, self.backup(self.demo, "UPDATE pc_storage SET purpose='business'"), 1, "身份模式")

    def test_structure_and_keys_checked_even_if_both_copies_match(self):
        with create_server(self.demo):
            pass
        for change, label in (
            ("DROP TABLE checklists_reviews", "结构"),
            ("DROP TRIGGER organization_department_version", "结构"),
            ("CREATE INDEX unrelated ON tasks(station)", "结构"),
            ("ALTER TABLE training_certificate_history MODIFY fields LONGBLOB NOT NULL", "结构"),
            ("ALTER TABLE activity_records DROP INDEX activity_station, ADD INDEX activity_station(role)", "结构"),
            ("ALTER TABLE daily DROP PRIMARY KEY, MODIFY station VARCHAR(64) NULL", "结构"),
        ):
            altered = self.backup(self.demo, change)
            if "DROP PRIMARY KEY" in change:
                with closing(connect(altered)) as raw, closing(raw.cursor()) as cursor:
                    cursor.execute("INSERT INTO daily VALUES(NULL,'2026-11-06',100,1)")
                    raw.commit()
            twin = self.backup(altered)
            self.compare(altered, twin, 1, label)
            if change.startswith("DROP TRIGGER"):
                with closing(connect(altered)) as raw, closing(raw.cursor()) as cursor:
                    cursor.execute("""CREATE TRIGGER organization_department_version BEFORE UPDATE ON organization_state
                                      FOR EACH ROW SET NEW.version=OLD.version""")
                self.compare(altered, self.backup(altered), 1, label)

    def test_register_attachments_checked_against_operations_even_when_copies_match(self):
        # 同名原件，两个设备交错追加，每个设备从 1 独立编号。
        with self.service(demo=True):
            for device, version in (("S1-D2", 0), ("S1-D1", 0), ("S1-D2", 1), ("S1-D1", 1)):
                path = f"/stations/S1/assets/register/{device}/attachments"
                body = dict(upload(png()), name="虚构资料.png", version=version,
                            registerVersion=1, requestId=uuid4().hex)
                receipt = self.request("operator", path, body)
                self.assertEqual(receipt, self.request("operator", path, body))
        restored = self.backup(self.demo)
        self.compare(self.demo, restored, 0, "结构和内容一致")
        # 实际恢复时从命令行直接运行，不能依赖测试套件配置的模块路径。
        command = [sys.executable, "-E", "-B", Path(audit.__file__).resolve()]
        result = subprocess.run(command, capture_output=True, text=True, env=pair(self.demo, restored), timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("结构和内容一致", result.stdout)
        for change, label in (
            ("DELETE FROM assets_register_attachments WHERE deviceId='S1-D1' AND version=2", "追加记录"),
            ("DELETE FROM assets_register_attachments WHERE deviceId='S1-D2'", "追加记录"),
            ("DELETE FROM activity_records WHERE subjectId='S1-D1' AND version=2", "追加记录"),
            ("UPDATE activity_records SET subjectId='S1-D2' WHERE subjectId='S1-D1'", "追加记录"),
            ("UPDATE activity_records SET role='reviewer' WHERE subjectId='S1-D2'", "追加记录"),
            ("UPDATE activity_records SET version=1 WHERE subjectId='S1-D1'", "追加记录"),
            ("DELETE FROM assets_register_attachments WHERE deviceId='S1-D1' AND version=1", "台账资料"),
            ("UPDATE assets_register_attachments SET content=REPEAT(CHAR(0),LENGTH(content))", "台账资料"),
            ("UPDATE assets_register_attachments SET role='manager'", "台账资料"),
            ("UPDATE assets_register SET active=0 WHERE device='S1-D1'", "台账资料"),
        ):
            with self.subTest(change=change):
                altered = self.backup(self.demo, change)
                twin = self.backup(altered)
                before = state(altered, twin)
                self.compare(altered, twin, 1, label)
                self.assertEqual(before, state(altered, twin))

    def test_certificate_history_accepts_legacy_baseline_and_void(self):
        with create_server(self.business, accounts_path=self.accounts):
            pass
        with session(self.business, "business", write=True) as db:
            db.execute("UPDATE training_certificates SET version=7 WHERE stationId='S1' AND id='S1-C3'")
            self.assertEqual(db.execute("SELECT count(*) FROM training_certificate_history").fetchone()[0], 0)
        self.compare(self.business, self.backup(self.business), 0, "结构和内容一致")
        with session(self.business, "business", write=True) as db:
            path = ["certificates", "S1-C3"]
            old = training.handle(db, "GET", "S1", path, {}, "operator", {})
            body = {k: old[k] for k in training.CERTIFICATE}
            training.handle(db, "PUT", "S1", path, {}, "operator", dict(body, version=7, reviewDate="2028-04-01"))
            training.handle(db, "POST", "S1", path + ["void"], {}, "operator",
                            dict(version=8, confirm=True, reason="虚构资料作废"))
            history = training.handle(db, "GET", "S1", path + ["history"], {}, "reviewer", {})
            self.assertEqual([(h["version"], h["action"]) for h in history],
                             [(9, "void"), (8, "update"), (7, "baseline")])
        self.compare(self.business, self.backup(self.business), 0, "结构和内容一致")

        # 旧证件没有站内操作记录，单凭历史也能识别不可能的流转。
        for change in (
            "SET action='update' WHERE version=9",
            "SET reason='' WHERE version=9",
            "SET reason='   ' WHERE version=9",
            "SET reason='" + "甲" * 241 + "' WHERE version=9",
            "SET reason=CONCAT(CHAR(1),'虚构资料') WHERE version=9",
            "SET role='manager' WHERE version=9",
            "SET fields=(SELECT fields FROM (SELECT fields FROM training_certificate_history WHERE version=7 LIMIT 1) saved) WHERE version=8",
            "SET action='void',reason='虚构资料' WHERE version=8",
            "SET action='create' WHERE version=8",
            "SET action='unknown' WHERE version=8",
            "SET action='baseline',role=NULL WHERE version=8",
            "SET at='2099-01-01T00:00:00+08:00' WHERE version=8",
            "SET action='create',role='operator' WHERE version=7",
            "SET version=6 WHERE version=7",
        ):
            with self.subTest(change=change):
                altered = self.backup(self.business, "UPDATE training_certificate_history " + change)
                self.compare_certificate_copies(altered)

    def compare_certificate_copies(self, altered, status=1):
        twin = self.backup(altered)
        before = state(altered, twin)
        self.compare(altered, twin, status, "持证台账" if status else "结构和内容一致")
        self.assertEqual(before, state(altered, twin))

    def test_certificate_void_matches_recorded_operations(self):
        path = "/stations/S1/training/certificates"
        with self.service(demo=True):
            created = self.request("operator", path, dict(
                personId="DEMO-HOLDER", person="虚构持证人", department="虚构一班", project="虚构二部",
                category="虚构作业证", number="DEMO-CERT", reviewDate="2027-04-01"))
            self.request("operator", path + "/" + created["id"] + "/void",
                         dict(version=1, confirm=True, reason="虚构资料\n重复登记"))
        self.compare(self.demo, self.backup(self.demo), 0, "结构和内容一致")
        # 升级前的创建无需补记。若已有操作，不能留下孤立记录或把作废解释成修订。
        prefix = self.backup(self.demo, "DELETE FROM activity_records WHERE resource='certificate' AND version=1")
        self.compare_certificate_copies(prefix, 0)
        for change in (
            "UPDATE training_certificate_history SET action='update' WHERE version=2",
            "UPDATE training_certificate_history SET action='update',reason='' WHERE version=2",
            "DELETE FROM training_certificate_history",
            "UPDATE activity_records SET action='修订证件' WHERE version=2",
            "UPDATE activity_records SET subjectId='missing' WHERE version=2",
            "UPDATE activity_records SET stationId='S2' WHERE version=2",
            "UPDATE activity_records SET role='reviewer' WHERE version=2",
            "UPDATE activity_records SET version=1 WHERE version=2",
            "UPDATE activity_records SET id=id+100 WHERE version=1",
            "DELETE FROM activity_records WHERE version=2",
        ):
            with self.subTest(change=change):
                self.compare_certificate_copies(self.backup(self.demo, change))

    def test_certificate_history_and_manifest_on_identical_copies(self):
        fields = dict(personId="DEMO-HOLDER", person="虚构持证人", department="虚构一班",
                      project="虚构一部", category="虚构作业证", number="DEMO-CERT", reviewDate="2027-03-01")
        with self.service(demo=True):
            created = self.request("operator", "/stations/S1/training/certificates", fields)
        self.compare(self.demo, self.backup(self.demo), 0, "结构和内容一致")
        with session(self.demo, "demo", write=True) as db:
            fields["reviewDate"] = "2027-03-08"
            tail = ["certificates", created["id"]]
            saved = training.handle(db, "PUT", "S1", tail, {}, "operator", dict(fields, version=1))
            record_changes(db, ["", "api", "stations", "S1", "training", *tail], "operator", None, saved)
        self.compare(self.demo, self.backup(self.demo), 0, "结构和内容一致")

        def manifest(source, status):
            with audit.snapshot(source) as (db, mode, names):
                if status:
                    with self.assertRaisesRegex(audit.Mismatch, "持证台账") as error:
                        audit.check_records(db, mode)
                    for hidden in (*fields.values(), "虚构二部", source.name, created["id"]):
                        self.assertFalse(hidden in str(error.exception))
                else:
                    tables, rows = audit.check_records(db, mode)
                    self.assertEqual(tables, len(names))
                    self.assertGreater(rows, 0)

        manifest(self.demo, 0)
        changes = [(f"UPDATE training_certificates SET {key}=? WHERE id=?", ("虚构二部", created["id"]))
                   for key in (*training.CERTIFICATE, "updatedAt")]
        changes.extend([
            ("UPDATE training_certificates SET version=3 WHERE id=?", (created["id"],)),
            ("DELETE FROM training_certificates WHERE id=?", (created["id"],)),
            ("UPDATE training_certificate_history SET stationId='S2' WHERE version=1", ()),
            ("UPDATE training_certificate_history SET certificateId='missing' WHERE version=1", ()),
            ("DELETE FROM training_certificate_history WHERE version=2", ()),
        ])
        for raw in ("{", "[]", "{}", json.dumps(dict(fields, person=None)), json.dumps(dict(fields, extra="")),
                    '{"project":"虚构二部",' + json.dumps(fields)[1:], json.dumps(json.dumps(fields))):
            changes.append(("UPDATE training_certificate_history SET fields=? WHERE version=2", (raw,)))
        for statement, values in changes:
            with self.subTest(change=statement):
                altered = self.backup(self.demo, statement, values)
                self.compare_certificate_copies(altered)
                if "SET project=" in statement:
                    before = state(altered)
                    manifest(altered, 1)
                    self.assertEqual(before, state(altered))

    def test_same_damage_training_image_rejected_in_full_comparison(self):
        with self.service(demo=True):
            self.request("operator", "/stations/S1/training/records/S1-T1106/photos",
                         dict(version=1, photos=[upload(png())]))
        damaged = self.backup(self.demo, "DELETE FROM training_photos")
        self.compare(damaged, self.backup(damaged), 1, "整轮")

    def test_reject_alias_empty_database_identity_and_mixed_modes(self):
        with create_server(self.business, accounts_path=self.accounts), create_server(self.demo):
            pass
        target = self.backup(self.business)
        self.compare(self.business, self.demo, 1, "身份模式")
        self.compare(self.accounts, target, 1, "账号库")
        self.compare(self.business, self.accounts, 1, "账号库")
        empty = testkit.fresh(self)
        self.compare(self.business, empty, 1, "无法核对")
        with closing(connect(empty)) as raw:
            self.assertEqual(Connection(raw, empty).tables(), set())
        self.compare(replace(target, host="localhost"), target, 1, "独立恢复件")
        self.compare(self.business, replace(target, name="missing_" + uuid4().hex), 1, "无法核对")
        self.compare(self.business, self.backup(self.business, "CREATE TABLE identity_accounts(id BIGINT)"),
                     1, "账号库")
