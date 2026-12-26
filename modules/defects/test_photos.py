"""仅用隔离库和程序生成的虚构色块验证缺陷分步附图。"""

import json
from contextlib import contextmanager
from unittest.mock import patch
from uuid import uuid4

import database
import testkit
from domain import Problem
from modules import defects
from modules.defects import photos
from modules.evidence.images import MAX_BYTES
from modules.evidence.test_evidence import jpeg, png, upload

if __package__:
    from .test_defects import DefectCase, REPORT
else:
    from test_defects import DefectCase, REPORT


class DefectPhotoTest(DefectCase):
    def setUp(self):
        super().setUp()
        self.record = self.call(body=dict(REPORT, discoveredAt="2024-11-30T23:00"))
        self.did = self.record["id"]
        self.path = self.did + "/actions"

    def step(self, item, action, **fields):
        role = "reviewer" if action in ("return", "archive") else "operator"
        body = dict(action=action, version=item["version"], note="虚构步骤", **fields)
        saved = self.call(self.path, body, role)
        self.assertNotIn("photos", saved)
        self.assertEqual(saved["history"][:-1], item["history"])
        self.assertEqual(saved["history"][-1]["version"], item["version"] + 1)
        return saved

    def read(self, pid, role="operator"):
        return defects.handle(self.db, "GET", "S1", [self.did, "photos", pid], {}, role, {})

    @contextmanager
    def damaged(self, sql, *args):
        self.db.begin_write()
        self.db.execute("SAVEPOINT fixture")
        try:
            self.assertGreater(self.db.execute(sql, args).rowcount, 0)
            yield
        finally:
            self.db.execute("ROLLBACK TO fixture")
            self.db.execute("RELEASE fixture")

    def mismatch(self, fn, *args):
        with self.assertRaises(Problem) as caught:
            fn(*args)
        self.assertEqual((caught.exception.status, str(caught.exception)), (409, "消缺附图与原记录不符"))

    def test_round_proof_checks_the_whole_step_and_all_previous_submissions(self):
        raw = png(1024)
        replacement = png(1024, pixels=b"\0\x10\x20\x30")
        self.assertNotEqual(raw, replacement)
        self.assertEqual(len(raw), len(replacement))
        progress = self.step(self.record, "progress", photos=[upload(raw), upload(replacement)])
        original = self.step(progress, "submit", photos=[upload(raw)])
        returned = self.step(original, "return")
        current = self.step(returned, "submit", photos=[upload(jpeg(), "jpeg")])
        current_pid = current["history"][-1]["photos"][0]["id"]
        first, second = (p["id"] for p in progress["history"][-1]["photos"])
        changed_id = ("0" if first[0] != "0" else "1") + first[1:]
        self.assertIsNone(photos.check_restore(self.db))
        for sql, args, survivor in (
            ("DELETE FROM defects_photos WHERE version=2 AND position=1", (), second),
            ("DELETE FROM defects_photos WHERE version=2 AND position=2", (), first),
            ("DELETE FROM defects_photos WHERE version=2", (), None),
            ("DELETE FROM defects_photos WHERE version=3", (), None),
            ("DELETE FROM defects_photo_rounds WHERE version=2", (), second),
            ("UPDATE defects_photo_rounds SET manifest='[]' WHERE version=2", (), second),
            ("UPDATE defects_photos SET id=? WHERE version=2 AND position=1", (changed_id,), second),
            ("UPDATE defects_photos SET name='虚构更名.png' WHERE version=2", (), second),
            ("UPDATE defects_photos SET content=? WHERE version=2 AND position=1", (replacement,), second),
            ("UPDATE defects_photos SET content=? WHERE version=2 AND position=1", (bytes(1024),), second),
        ):
            with self.subTest(sql=sql), self.damaged(sql, *args):
                self.mismatch(photos.check_restore, self.db)
                if survivor:
                    self.mismatch(self.read, survivor)
                self.assertEqual(self.read(current_pid)[2], jpeg())
                self.mismatch(defects.handle, self.db, "POST", "S1", [self.did, "actions"], {},
                              "reviewer", dict(action="archive", version=5))
                self.assertEqual(tuple(self.db.execute(
                    "SELECT status,version FROM defects_records WHERE id=?", (self.did,)).fetchone()),
                    ("submitted", 5))
        with self.damaged("UPDATE defects_photos SET position=3 WHERE version=2 AND position=1"):
            self.db.execute("UPDATE defects_photos SET position=1 WHERE version=2 AND position=2")
            self.db.execute("UPDATE defects_photos SET position=2 WHERE version=2 AND position=3")
            self.mismatch(photos.check_restore, self.db)
        with self.damaged("DELETE FROM defects_photos WHERE version=2"):
            self.db.execute("DELETE FROM defects_photo_rounds WHERE version=2")
            # 两侧都消失后与原本无图的进展不可区分。
            self.assertIsNone(photos.check_restore(self.db))
        self.step(current, "archive")
        self.assertIsNone(photos.check_restore(self.db))

    def test_old_step_never_backfilled_but_still_checks_bytes_and_links(self):
        item = self.step(self.record, "progress")
        old = [uuid4().hex, uuid4().hex]
        with testkit.transaction(self.db):
            testkit.drop_table(self.db, "defects_photo_rounds")
            self.db.executemany("INSERT INTO defects_photos VALUES ('S1',?,2,?,?,?,'image/png',?)",
                                [(self.did, n, pid, "虚构旧图", png(1024)) for n, pid in enumerate(old, 1)])
        with database.session(self.db.config, "demo") as reader:
            self.assertIsNone(photos.check_restore(reader))
            self.assertIsNone(photos.require_available(reader, "S1", self.did))
            raw = defects.handle(reader, "GET", "S1", [self.did, "photos", old[0]], {}, "operator", {})
            self.assertEqual(raw[2], png(1024))
        with testkit.transaction(self.db):
            defects.initialize(self.db)
            defects.initialize(self.db)
        self.assertFalse(self.db.execute("SELECT 1 FROM defects_photo_rounds").fetchone())
        self.assertIsNone(photos.check_restore(self.db))
        for field, value in (("name", " "), ("name", " 图"), ("name", "虚构/图"), ("name", "图" * 129),
                             ("id", "虚构坏编号"), ("mime", "image/gif"), ("mime", "image/jpeg"),
                             ("content", "非原图"), ("content", b""), ("content", png(MAX_BYTES + 1)),
                             ("content", bytes(1024)), ("position", 3)):
            with self.subTest(field=field), self.damaged(
                    f"UPDATE defects_photos SET {field}=? WHERE position=1", value):
                self.mismatch(photos.check_restore, self.db)
                self.mismatch(self.read, old[1])

        # 整数列不能原样存下 2.5。只在取原件时让数据库返回小数序号，其余字段仍用真实行。
        run = self.db.run

        def fractional_position(result, sql, params):
            if sql.startswith("SELECT position,id,name,mime,"):
                sql = sql.replace("SELECT position,", "SELECT CASE WHEN position=1 THEN 2.5 ELSE position END,", 1)
            return run(result, sql, params)

        with patch.object(self.db, "run", fractional_position):
            self.mismatch(photos.check_restore, self.db)
            self.mismatch(self.read, old[1])
        with self.damaged("DELETE FROM defects_photos WHERE position=1"):
            self.mismatch(photos.check_restore, self.db)
        # 仅据旧图无法检出末张丢失或同格式有效替换。不能由当前所剩内容补造依据。
        with self.damaged("DELETE FROM defects_photos WHERE position=2"):
            self.assertIsNone(photos.check_restore(self.db))
        with self.damaged("UPDATE defects_photos SET content=?", png(1024, pixels=b"\0\x01\x02\x03")):
            self.assertIsNone(photos.check_restore(self.db))
        submitted = self.step(self.call(self.did), "submit", photos=[upload(png())])
        self.assertEqual([r[0] for r in self.db.execute("SELECT version FROM defects_photo_rounds")],
                         [item["version"] + 1])
        self.step(submitted, "archive")
        self.assertIsNone(photos.check_restore(self.db))

    def test_orphan_wrong_station_version_and_action_are_rejected(self):
        self.step(self.record, "progress", photos=[upload(png())])
        self.db._query("SET SESSION FOREIGN_KEY_CHECKS=0")
        try:
            for sql in (
                "DELETE FROM defects_records WHERE version=2",
                "DELETE FROM defects_history WHERE version=2",
                "UPDATE defects_records SET version=1 WHERE version=2",
                "UPDATE defects_records SET version=3 WHERE version=2",
                "UPDATE defects_history SET action='start' WHERE version=2",
                "UPDATE defects_history SET role='reviewer' WHERE version=2",
                "UPDATE defects_photos SET version=1",
                "UPDATE defects_photos SET stationId='S2'",
                "UPDATE defects_photos SET defectId='missing'",
            ):
                with self.subTest(sql=sql), self.damaged(sql):
                    self.mismatch(photos.check_restore, self.db)
        finally:
            self.db._query("SET SESSION FOREIGN_KEY_CHECKS=1")
        # 原件和校验记录一起错挂至另一个真实存在的进展，仍须从原轮次依据判错。
        other = self.call(body=REPORT)
        self.call(other["id"] + "/actions", dict(action="progress", version=1, note="虚构对照"))
        with self.damaged("UPDATE defects_photos SET defectId=?", other["id"]):
            self.db.execute("UPDATE defects_photo_rounds SET defectId=?", (other["id"],))
            self.mismatch(photos.check_restore, self.db)
        self.assertIsNone(photos.check_restore(self.db))

    def test_failed_manifest_write_is_atomic_and_lists_do_not_load_photos(self):
        testkit.reject_write(self.db, "reject_round", "defects_photo_rounds")
        with self.assertRaises(database.IntegrityError):
            self.step(self.record, "submit", photos=[upload(jpeg(), "jpeg")],
                      recoveredAt="2024-12-01T00:00")
        self.assertEqual(self.call(self.did), self.record)
        for table in ("defects_photos", "defects_photo_rounds"):
            self.assertFalse(self.db.execute("SELECT 1 FROM " + table).fetchone())
        testkit.allow_write(self.db, "reject_round")
        self.step(self.record, "progress", photos=[upload(png())])

        with testkit.trace(self.db) as queries:
            for route in ("", "stats", "stats/report"):
                self.assertTrue(self.call(route))
        self.assertFalse(any("defects_photos" in sql or "defects_photo_rounds" in sql for sql in queries))

    def test_order_and_binary_are_preserved_only_on_their_own_step(self):
        samples = [(jpeg(), "jpeg"), (png(MAX_BYTES), "png"), (jpeg(progressive=True), "jpeg")]
        images = [upload(data, kind) for data, kind in samples]
        images[0]["name"] = "  " + "图" * 128 + "  "
        progress = self.step(self.record, "progress", photos=images)
        refs = progress["history"][-1]["photos"]
        self.assertEqual(len({ref["id"] for ref in refs}), 3)
        for ref, photo, (data, kind) in zip(refs, images, samples):
            self.assertEqual(ref, dict(id=ref["id"], name=photo["name"].strip(),
                                       mime="image/" + kind, size=len(data)))
        first = self.step(progress, "submit", photos=images[:1], recoveredAt="2024-12-01T00:00")
        original, = first["history"][-1]["photos"]
        self.assertNotIn(original["id"], [r["id"] for r in refs])
        returned = self.step(first, "return")
        revised = self.step(returned, "submit", photos=[])
        archived = self.step(revised, "archive")
        self.assertIsNone(archived["recoveredAt"])
        self.assertEqual([e["version"] for e in archived["history"] if "photos" in e], [2, 3])
        with testkit.transaction(self.db):
            defects.initialize(self.db)
        self.assertEqual(self.call(self.did), archived)
        self.assertEqual(self.call(self.did + "/history", role="manager"), archived["history"])
        for ref, (data, kind) in zip([*refs, original], [*samples, samples[0]]):
            suffix = ".png" if kind == "png" else ".jpg"
            for role in ("operator", "reviewer", "manager"):
                self.assertEqual(self.read(ref["id"], role), (ref["id"] + suffix, ref["mime"], data))
        csv = defects.handle(self.db, "GET", "S1", ["stats", "export"], {}, "reviewer", {})[2]
        summaries = json.dumps([self.call(), self.call("stats"), self.call("stats/report")], ensure_ascii=False)
        for marker in ("photos", "data:image", *(ref[k] for ref in [*refs, original] for k in ("id", "name"))):
            self.assertNotIn(marker, summaries + csv)

    def test_only_new_uploads_on_progress_or_submit_without_relaxing_old_rules(self):
        image = upload(png())
        body = dict(action="progress", version=1, note="虚构进展", photos=[image])
        self.reject(400, body=dict(REPORT, photos=[]))
        self.reject(400, self.path, dict(body, action="start", photos=[]))
        self.reject(400, self.path, dict(body, note=" "))
        self.reject(400, self.path, dict(body, action="submit", note=" "))
        self.reject(400, self.path, dict(body, action="submit", recoveredAt="2024-11-30T22:59"))
        self.reject(400, self.path, dict(body, recoveredAt="2024-11-30T23:10"))
        self.reject(403, self.path, body, "reviewer")
        self.reject(403, self.path, body, "manager")
        self.reject(403, self.path, body, sid="S2")
        for invalid in (None, {}, "虚构", [None], [image] * 4, [dict(image, id="old")],
                        [dict(image, name=" ")], [dict(image, name="图" * 129)], [dict(image, name="目录/图")],
                        [image, upload(b"invalid")], [upload(png(), "jpeg")], [upload(png(MAX_BYTES + 1))]):
            self.reject(400, self.path, dict(body, photos=invalid))
        self.assertEqual(self.call(self.did), self.record)
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_photos").fetchone()[0], 0)
        submitted = self.step(self.record, "submit", photos=[image])
        self.reject(409, self.path, body)
        for action in ("return", "archive"):
            self.reject(400, self.path, dict(body, action=action, version=2, photos=[]), "reviewer")
        returned = self.step(submitted, "return")
        ref, = submitted["history"][-1]["photos"]
        for existing in (ref, dict(id=ref["id"])):
            self.reject(400, self.path, dict(body, action="submit", version=3, photos=[existing]))
        revised = self.step(returned, "submit")
        self.assertNotIn("photos", revised["history"][-1])
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_photos").fetchone()[0], 1)

    def test_download_checks_station_defect_and_history(self):
        item = self.step(self.record, "progress", photos=[upload(png())])
        ref, = item["history"][-1]["photos"]
        suffix = "/photos/" + ref["id"]
        other = self.call(body=REPORT)
        self.reject(404, other["id"] + suffix)
        self.reject(404, self.did + "/photos/missing")
        self.reject(404, self.did + suffix, sid="S2", role="manager")
        self.reject(403, self.did + suffix, sid="S2")
        self.reject(400, self.did + suffix + "?version=2")
        with testkit.transaction(self.db):
            self.db.execute("UPDATE defects_records SET version=1 WHERE id=?", (self.did,))
        self.reject(404, self.did + suffix)
        self.assertEqual(self.call(self.did + "/history"), self.record["history"])

    def test_late_insert_failure_rolls_back_only_the_current_step(self):
        testkit.reject_write(self.db, "reject_second", "defects_photos", "NEW.`position`=2")
        self.db.begin_write()
        image = upload(png())
        args = (self.db, "POST", "S1", [self.did, "actions"], {}, "operator")
        saved = defects.handle(*args, dict(action="progress", version=1, note="虚构进展", photos=[image]))
        with self.assertRaises(database.IntegrityError):
            defects.handle(*args, dict(action="submit", version=2, note="虚构提交",
                                       recoveredAt="2024-12-01T00:00", photos=[image, image]))
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(defects.handle(self.db, "GET", "S1", [self.did], {}, "reviewer", {}), saved)
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_photos").fetchone()[0], 1)
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_event_times WHERE version>1").fetchone()[0], 0)
        self.assertEqual(testkit.orphans(self.db), [])
        self.db.rollback()
        self.assertEqual(self.call(self.did), self.record)
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_photos").fetchone()[0], 0)
