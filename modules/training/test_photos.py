"""以程序生成的虚构色块验证培训图片、历史版本和恢复后的读取。"""
import hashlib
import sqlite3
import unittest

from domain import Problem
from modules import training
from modules.evidence.test_evidence import jpeg, png, upload


RECORD = "records/S1-T1106"
OTHER = "records/S1-T1118"
LIMIT = 512 * 1024


class TrainingPhotoTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        training.initialize(self.db)
        self.db.commit()

    def call(self, path=RECORD, method="GET", body=None, role="operator", sid="S1", query=None):
        return training.handle(self.db, method, sid, path.split("/"), query or {}, role, body)

    def append(self, *photos, path=RECORD, version=1):
        return self.call(path + "/photos", "POST", dict(version=version, photos=list(photos)))

    def rejects(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as raised:
            self.call(*args, **kwargs)
        self.assertEqual(raised.exception.status, status)
        self.assertTrue(str(raised.exception).strip())

    def test_exact_manifest_order_original_bytes_and_text_revision(self):
        original = self.call()
        self.assertIs(original["photoUploads"], True)
        self.assertEqual(original["photos"], [])
        a, b, c = png(), jpeg(), jpeg(progressive=True)
        base = upload(a)
        files = [dict(base, name="  " + "图" * 124 + ".PnG  "),
                 dict(upload(b, "jpeg"), name="虚构课件.JPG"),
                 dict(upload(c, "jpeg"), name="虚构课件.JPG")]
        first = self.append(*files)
        self.assertEqual(first, self.call(role="reviewer"))
        self.assertEqual([f["mime"] for f in first["attachments"]], ["image/svg+xml", "application/pdf"])
        self.assertEqual(len(first["photos"]), 3)
        for index, (ref, source, raw) in enumerate(zip(first["photos"], files, (a, b, c)), 1):
            self.assertRegex(ref["id"], "^[0-9a-f]{32}$")
            mime = "image/png" if index == 1 else "image/jpeg"
            self.assertEqual(ref, dict(id=ref["id"], name=source["name"].strip(), mime=mime, size=len(raw),
                                      sha256=hashlib.sha256(raw).hexdigest(), version=2, position=index,
                                      uploadedAt=first["updatedAt"]))
            suffix = ".png" if index == 1 else ".jpg"
            filename = "电力云平台-培训图片-" + ref["id"] + suffix
            self.assertEqual(self.call(RECORD + "/photos/" + ref["id"], role="manager"), (filename, mime, raw))

        fields = {key: original[key] for key in training.RECORD}
        self.assertEqual({key: first[key] for key in fields}, fields)
        edited = self.call(RECORD, "PUT", dict(fields, version=2, title="虚构新标题", date="2027-02-01"))
        self.assertEqual(set(edited), set(original) - {"attachments", "photos", "photoUploads"})
        self.assertEqual(self.call("records", query={"month": ["2027-02"]})["records"], [edited])
        self.assertEqual(self.call()["photos"], first["photos"])
        next_round = self.append(dict(upload(b, "jpeg"), name="虚构课件.JpEg"), version=3)
        self.assertEqual(next_round["photos"][:3], first["photos"])
        latest = next_round["photos"][-1]
        self.assertEqual((latest["version"], latest["position"], latest["uploadedAt"]),
                         (4, 1, next_round["updatedAt"]))
        self.assertEqual(len({p["id"] for p in next_round["photos"]}), 4)
        self.assertEqual(self.call(RECORD + "/photos/" + first["photos"][2]["id"])[2], c)

    def test_invalid_batch_never_stores_the_valid_prefix(self):
        initial = self.call()
        good = upload(png())
        path = RECORD + "/photos"
        for version in (True, False, None, 1.0, 0, -1, "1", [], {}):
            self.rejects(400, path, "POST", dict(version=version, photos=[good]))
        for body in (None, [], {}, {"version": 1}, {"photos": [good]},
                     dict(version=1, photos=[good], stationId="S1")):
            self.rejects(400, path, "POST", body)
        for files in (None, good, [], [good] * 4, "图片"):
            self.rejects(400, path, "POST", dict(version=1, photos=files))
        invalid = [None, 1, [], {"id": "虚构已存编号"}, dict(good, size=123), dict(good, dataUrl=3),
                   dict(good, dataUrl="data:image/png;base64,!!!"), upload(jpeg(), "png"),
                   upload(png(), "jpeg"), upload(jpeg()[:-2], "jpeg"), upload(png()[:-1]),
                   upload(png(LIMIT + 1))]
        for name in ("", None, " ", "图" * 125 + ".png", "虚构/a.png", "虚构\\a.png", "C:a.png",
                     "虚构\n图.png", "缺后缀", "虚构.jpg", "虚构.png.pdf"):
            invalid.append(dict(good, name=name))
        for bad in invalid:
            self.rejects(400, path, "POST", dict(version=1, photos=[good, bad]))
        self.assertEqual(self.db.execute("SELECT count(*) FROM training_photos").fetchone()[0], 0)
        self.assertEqual(self.call(), initial)

    def test_scoped_reads_and_no_reference_reuse(self):
        data = dict(version=1, photos=[upload(png())])
        path = RECORD + "/photos"
        for role in ("reviewer", "manager"):
            self.rejects(403, path, "POST", data, role=role)
        self.rejects(400, path, "POST", data, query={"q": [""]})
        self.rejects(404, "records/absent/photos", "POST", data)
        item = self.call(path, "POST", data)["photos"][0]
        pid = item["id"]
        self.rejects(409, path, "POST", data)
        self.rejects(400, OTHER + "/photos", "POST", dict(version=1, photos=[{"id": pid}]))
        other = self.call(OTHER + "/photos", "POST", data)["photos"][0]
        self.assertNotEqual(pid, other["id"])
        self.rejects(404, OTHER + "/photos/" + pid)
        self.rejects(404, path + "/" + other["id"])
        self.rejects(400, path + "/" + pid, query={"download": ["1"]})
        self.rejects(403, path + "/" + pid, sid="S2")
        self.rejects(404, "records/S2-T1106/photos/" + pid, sid="S2", role="manager")
        self.rejects(404, path + "/" + pid, sid="S2", role="manager")
        self.rejects(404, path + "/unknown")
        self.rejects(404, path + "/" + pid, "PUT", data)
        self.rejects(404, path + "/" + pid, "DELETE")
        self.assertEqual(self.call(path + "/" + pid)[2], png())

    def test_second_insert_fails_rolls_back_first_photo_and_version(self):
        initial = self.call()
        self.db.execute("""CREATE TRIGGER reject_second BEFORE INSERT ON training_photos
            WHEN NEW.position=2 BEGIN SELECT RAISE(ABORT,'模拟保存中断'); END""")
        with self.assertRaises(sqlite3.IntegrityError), self.db:
            self.append(upload(png()), upload(jpeg(), "jpeg"))
        self.assertEqual(self.call(), initial)
        self.assertEqual(self.append(upload(png()))["version"], 2)

    def test_initialize_existing_records_then_restore_backup(self):
        # 仅在本测试的内存库中模拟还没有图片表的历史库。
        self.db.execute("DROP TABLE training_photos")
        record = self.call("records")["records"][0]
        path = "records/" + record["id"]
        fields = {key: record[key] for key in training.RECORD}
        prior = self.call(path, "PUT", dict(fields, version=1, title="虚构历史课"))
        training.initialize(self.db)
        training.initialize(self.db)
        detail = self.call(path)
        self.assertEqual({k: detail[k] for k in prior}, prior)
        self.assertEqual(detail["photos"], [])
        saved = self.append(upload(jpeg(), "jpeg"), version=2, path=path)
        self.db.commit()
        restored = sqlite3.connect(":memory:")
        self.addCleanup(restored.close)
        restored.row_factory = sqlite3.Row
        self.db.backup(restored)
        training.initialize(restored)

        def read(route):
            return training.handle(restored, "GET", "S1", route.split("/"), {}, "reviewer", None)

        self.assertEqual(read(path), saved)
        self.assertEqual(read(path + "/photos/" + saved["photos"][0]["id"])[2], jpeg())
        self.assertEqual(read("records/S1-T1006")["photos"], [])


if __name__ == "__main__":
    unittest.main()
