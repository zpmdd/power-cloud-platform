"""用隔离服务核对培训图片、版本、导出和活动的事务边界。"""
import base64
import csv
import hashlib
import io
import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from threading import Barrier

if __package__:
    from . import test_activity_link, test_asset_register, test_inspection_photos
else:
    import test_activity_link, test_asset_register, test_inspection_photos


RECORDS = "training/records"
ITEM = RECORDS + "/S1-T1106"
PHOTOS = ITEM + "/photos"
REPORT = RECORDS + "?month=2026-11"
EXPORT = RECORDS + "/export?month=2026-11&snapshot="
OTHER = RECORDS + "/S1-T1118"
RECORD_FIELDS = ("date", "project", "title", "owner", "content", "attendees", "assessment")


def upload(version, *sides):
    return dict(version=version, photos=[test_inspection_photos.photo(side) for side in sides])


class TrainingPhotoActivityTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def check_file(self, ref, expected, role, route=PHOTOS):
        self.assertEqual(ref["mime"], "image/png")
        self.assertEqual(ref["size"], len(expected))
        digest = hashlib.sha256(expected)
        self.assertEqual(ref["sha256"], digest.hexdigest())
        with closing(HTTPConnection("127.0.0.1", self.api.port, timeout=5)) as connection:
            path = "/api/stations/S1/" + route + "/" + ref["id"]
            connection.request("GET", path, headers=self.api.headers[role])
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers.get_content_type(), "image/png")
            self.assertEqual(response.headers.get_content_disposition(), "attachment")
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            token = base64.b64encode(digest.digest()).decode("ascii")
            self.assertEqual(response.headers["Content-Digest"], f"sha-256=:{token}:")
            self.assertEqual(response.read(), expected)

    def test_photo_batch_preserves_attendance_and_invalidates_export_snapshot(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                initial, report, other = api.send(ITEM), api.send(REPORT), api.send(OTHER)
                self.assertIs(initial["photoUploads"], True)
                self.assertEqual(initial["photos"], [])
                # 使用两个同名图。较大的一张超过普通表单上限，但仍在单图限制内。
                sizes = (180, 3)
                body = upload(1, *sizes)
                for role in ("reviewer", api.reader):
                    api.send(PHOTOS, body, 403, role=role)
                api.request("operator", "/stations/S2/" + PHOTOS, body, 403)
                api.unchanged()
                saved = api.send(PHOTOS, body)
                api.changed("training", ("追加培训图片", initial["id"], 2, "operator"))
                self.assertEqual(saved, api.send(ITEM, role="reviewer"))
                self.assertEqual(saved, api.send(ITEM, role=api.reader))
                self.assertEqual(saved["version"], 2)
                self.assertEqual([item["mime"] for item in saved["attachments"]], ["image/svg+xml", "application/pdf"])
                self.assertEqual(len(saved["photos"]), 2)
                self.assertEqual(len({p["id"] for p in saved["photos"]}), 2)
                self.assertEqual(len({p["name"] for p in saved["photos"]}), 1)
                for key in (*RECORD_FIELDS, "status", "id", "stationId"):
                    self.assertEqual(saved[key], initial[key])
                for position, (ref, side) in enumerate(zip(saved["photos"], sizes), 1):
                    self.assertEqual((ref["version"], ref["position"], ref["uploadedAt"]), (2, position, saved["updatedAt"]))
                    self.check_file(ref, test_inspection_photos.sample(side), "reviewer")
                    api.send(OTHER + "/photos/" + ref["id"], status=404)
                    api.request("manager", "/stations/S2/" + RECORDS + "/S2-T1106/photos/" + ref["id"], status=404)
                    api.request("operator", "/stations/S2/" + PHOTOS + "/" + ref["id"], status=403)
                api.send(PHOTOS, body, 409)
                api.send(EXPORT + report["snapshot"], status=409)
                latest = api.send(REPORT)
                self.assertEqual(latest["attendees"], report["attendees"])
                self.assertNotEqual(latest["snapshot"], report["snapshot"])
                self.assertEqual(len(latest["records"]), len(report["records"]))
                exported = list(csv.reader(io.StringIO(api.send(EXPORT + latest["snapshot"]))))
                row = next(r for r in exported if r[-3] == saved["id"])
                self.assertEqual((row[6], row[-2]), (str(initial["attendees"]), "2"))
                revised = dict({key: saved[key] for key in RECORD_FIELDS}, version=2, title="虚构复盘资料")
                api.send(ITEM, revised, method="PUT")
                api.changed("training", ("修订培训记录", initial["id"], 3, "operator"))
                self.assertEqual(api.send(ITEM)["photos"], saved["photos"])
                newest = api.send(PHOTOS, upload(3, 4))
                api.changed("training", ("追加培训图片", initial["id"], 4, "operator"))
                self.assertEqual(newest["photos"][:2], saved["photos"])
                self.assertEqual([(p["version"], p["position"]) for p in newest["photos"]], [(2, 1), (2, 2), (4, 1)])
                for info, side in zip(newest["photos"], (*sizes, 4)):
                    self.check_file(info, test_inspection_photos.sample(side), api.reader)
                self.assertEqual(api.send(OTHER), other)
                log = json.dumps(api.records, ensure_ascii=False)
                for photo in newest["photos"]:
                    for key in ("id", "sha256", "name"):
                        self.assertNotIn(photo[key], log)

    def test_batch_and_log_roll_back_on_any_failure(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                path = api.demo if demo else api.business
                initial, report = api.send(ITEM), api.send(REPORT)
                bad = upload(1, 3, 2)
                bad["photos"][-1]["dataUrl"] = "data:image/png;base64,AA=="
                api.send(PHOTOS, bad, 400)
                api.unchanged()
                self.assertEqual(api.send(ITEM), initial)
                with closing(sqlite3.connect(path)) as db, db:
                    self.assertEqual(db.execute("SELECT count(*) FROM training_photos").fetchone()[0], 0)
                    db.execute("""CREATE TRIGGER fail_picture_log BEFORE INSERT ON activity_records
                                  WHEN NEW.resource='training' BEGIN SELECT RAISE(ABORT, '虚构操作记录故障'); END""")
                valid = upload(1, 2, 3, 4)
                api.send(PHOTOS, valid, 503)
                self.assertEqual(api.send(ITEM), initial)
                self.assertEqual(api.send(REPORT), report)
                api.unchanged()
                with closing(sqlite3.connect(path)) as db, db:
                    self.assertEqual(db.execute("SELECT count(*) FROM training_photos").fetchone()[0], 0)
                    db.execute("DROP TRIGGER fail_picture_log")
                saved = api.send(PHOTOS, valid)
                api.changed("training", ("追加培训图片", initial["id"], 2, "operator"))
                self.assertEqual(len(saved["photos"]), 3)

    def test_record_edit_and_append_compete_for_the_same_version(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                original = api.send(ITEM)
                fields = {key: original[key] for key in RECORD_FIELDS}
                start = Barrier(2, timeout=5)

                def change(args):
                    route, method, body = args
                    start.wait()
                    return test_asset_register.AssetRegisterTest.request(
                        api, "operator", "/stations/S1/" + route, body, (200, 409), method=method)

                edits = [(ITEM, "PUT", dict(fields, version=1, title="虚构录入修订")), (PHOTOS, "POST", upload(1, 2))]
                with ThreadPoolExecutor(max_workers=2) as pool:
                    results = list(pool.map(change, edits))
                self.assertEqual(len([res for res in results if "error" in res]), 1)
                saved = api.send(ITEM)
                self.assertEqual(saved["version"], 2)
                if "error" in results[0]:
                    self.assertEqual(saved, results[1])
                    self.assertEqual(saved["title"], original["title"])
                    self.assertEqual(len(saved["photos"]), 1)
                    action = "追加培训图片"
                else:
                    self.assertEqual(saved["title"], edits[0][2]["title"])
                    self.assertEqual(saved["photos"], [])
                    action = "修订培训记录"
                api.changed("training", (action, original["id"], 2, "operator"))


if __name__ == "__main__":
    unittest.main()
