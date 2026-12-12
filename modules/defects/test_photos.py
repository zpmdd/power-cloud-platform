"""仅用内存库和程序生成的虚构色块验证缺陷分步附图。"""

import json
import sqlite3

from modules import defects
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
        with self.db:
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
        with self.db:
            self.db.execute("UPDATE defects_records SET version=1 WHERE id=?", (self.did,))
        self.reject(404, self.did + suffix)
        self.assertEqual(self.call(self.did + "/history"), self.record["history"])

    def test_late_insert_failure_rolls_back_only_the_current_step(self):
        self.db.execute("""
            CREATE TEMP TRIGGER reject_second BEFORE INSERT ON defects_photos
            WHEN NEW.position=2 BEGIN SELECT RAISE(ABORT, '虚构写入失败'); END""")
        self.db.execute("BEGIN IMMEDIATE")
        image = upload(png())
        args = (self.db, "POST", "S1", [self.did, "actions"], {}, "operator")
        saved = defects.handle(*args, dict(action="progress", version=1, note="虚构进展", photos=[image]))
        with self.assertRaises(sqlite3.IntegrityError):
            defects.handle(*args, dict(action="submit", version=2, note="虚构提交",
                                       recoveredAt="2024-12-01T00:00", photos=[image, image]))
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(defects.handle(self.db, "GET", "S1", [self.did], {}, "reviewer", {}), saved)
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_photos").fetchone()[0], 1)
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_event_times WHERE version>1").fetchone()[0], 0)
        self.assertEqual(self.db.execute("PRAGMA foreign_key_check").fetchall(), [])
        self.db.rollback()
        self.assertEqual(self.call(self.did), self.record)
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_photos").fetchone()[0], 0)
