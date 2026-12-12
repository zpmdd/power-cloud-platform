"""虚构设备登记附件。图片和文本全部在测试内生成。"""

import base64
import csv
import hashlib
import io
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from threading import Barrier
from uuid import uuid4

from domain import Problem
from modules import assets
from modules.evidence.test_evidence import jpeg, png, upload


DEVICE = "S1-D3"
ROW = "register/" + DEVICE
PATH = ROW + "/attachments"
OTHER = "register/S1-D4/attachments"
SECOND = "register/S2-D3/attachments"
TEXT = b"\xef\xbb\xbf" + "虚构示例\t甲\r\n记录二\n".encode()
LIMIT = 512 * 1024


def text_file(content=TEXT):
    return dict(name="虚构示例.TXT", dataUrl="data:text/plain;base64," + base64.b64encode(content).decode("ascii"))


def payload(file=None, version=0, register_version=1):
    return dict(file or text_file(), registerVersion=register_version, version=version, requestId=uuid4().hex)


def connect(path=":memory:"):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


class RegisterAttachmentTest(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        with self.db:
            assets.initialize(self.db)

    def call(self, path=PATH, method="GET", body=None, *, sid="S1", role="operator", query=None, db=None):
        return assets.handle(db or self.db, method, sid, path.split("/"), query or {}, role, body)

    def reject(self, status, *args, **kwargs):
        before = self.db.total_changes
        with self.assertRaises(Problem) as error:
            self.call(*args, **kwargs)
        self.assertEqual(error.exception.status, status)
        self.assertTrue(str(error.exception).strip())
        self.assertEqual(self.db.total_changes, before)

    def test_manifest_order_exact_fields_and_bytes(self):
        expected = dict(stationId="S1", deviceId=DEVICE, registerVersion=1, version=0, items=[])
        original = [self.call(key) for key in (DEVICE, ROW, ROW + "/history", "register/export", "stats")]
        self.assertEqual(self.call(), expected)
        for i, (source, name, mime, ext) in enumerate((
            (TEXT, "虚构示例.TXT", "text/plain", ".txt"),
            (png(LIMIT), "图" * 124 + ".PnG", "image/png", ".png"),
            (jpeg(), "虚构色块.JPG", "image/jpeg", ".jpg"),
            (jpeg(progressive=True), "虚构色块.JpEg", "image/jpeg", ".jpg"),
            (b"x" * LIMIT, "虚构示例.TXT", "text/plain", ".txt"),
        )):
            file = text_file(source) if mime == "text/plain" else upload(source, mime.split("/")[1])
            body = payload(dict(file, name=name), version=i)
            ref = self.call(PATH, "POST", body)
            self.assertRegex(ref["id"], r"^[a-f0-9]{32}$")
            self.assertNotEqual(ref["id"], body["requestId"])
            self.assertEqual(datetime.fromisoformat(ref["uploadedAt"]).utcoffset(), timedelta(hours=8))
            self.assertEqual(ref, dict(stationId="S1", deviceId=DEVICE, id=ref["id"], registerVersion=1,
                                       version=i+1, requestId=body["requestId"], name=name, mime=mime,
                                       size=len(source), sha256=hashlib.sha256(source).hexdigest(),
                                       uploadedAt=ref["uploadedAt"], role="operator"))
            expected["items"].append(ref)
            expected["version"] += 1
            self.assertEqual(self.call(role="reviewer"), expected)
            self.assertEqual(self.call(PATH + "/" + ref["id"], role="manager"),
                             ("电力云平台-设备资料-" + ref["id"] + ext, mime, source))
        self.assertEqual(len({entry["id"] for entry in expected["items"]}), 5)
        self.assertEqual(self.call(PATH + "/" + expected["items"][0]["id"])[2], TEXT)
        self.assertEqual([self.call(key) for key in (DEVICE, ROW, ROW + "/history", "register/export", "stats")],
                         original)

    def test_request_id_scoped_by_station_device_and_no_overwrite(self):
        one = payload()
        two = dict(one, **text_file(b"other device"))
        a = self.call(PATH, "POST", one)
        b = self.call(OTHER, "POST", two)
        c = self.call(PATH, "POST", payload(text_file(b"same name"), 1))
        self.assertEqual(len({a["id"], b["id"], c["id"]}), 3)
        self.assertEqual(a["requestId"], b["requestId"])
        self.assertEqual(a["name"], b["name"])
        self.assertEqual(self.call()["items"], [a, c])
        self.assertEqual(self.call(OTHER)["items"], [b])
        for path, ref, raw in ((PATH, a, TEXT), (OTHER, b, b"other device"), (PATH, c, b"same name")):
            self.assertEqual(self.call(path + "/" + ref["id"])[2], raw)
            self.reject(404, (OTHER if path == PATH else PATH) + "/" + ref["id"])
            self.reject(404, SECOND + "/" + ref["id"], role="manager", sid="S2")
        self.assertEqual(self.call(SECOND, sid="S2", role="manager")["items"], [])
        before = self.db.total_changes
        self.assertEqual(self.call(PATH, "POST", one), a)
        self.assertEqual(self.call(OTHER, "POST", two), b)
        self.assertEqual(self.db.total_changes, before)
        for changed in (dict(one, version=1), dict(one, registerVersion=2),
                        dict(one, name="另一个虚构文件.txt"), two):
            self.reject(409, PATH, "POST", changed)
        self.reject(409, PATH, "POST", payload(version=1))
        self.reject(409, PATH, "POST", payload(version=3))
        self.assertEqual(self.call()["items"], [a, c])

    def test_scopes_paths_and_queries(self):
        body = payload()
        ref = self.call(PATH, "POST", body)
        path = PATH + "/" + ref["id"]
        for role in ("reviewer", "manager"):
            self.reject(403, PATH, "POST", body, role=role)
            self.assertEqual(self.call(role=role)["items"], [ref])
            self.assertEqual(self.call(path, role=role)[2], TEXT)
        for route, method in ((PATH, "GET"), (path, "GET"), (PATH, "POST")):
            self.reject(400, route, method, body, query={"extra": [""]})
            self.reject(403, route, method, body, role="unknown")
            self.reject(403, route, method, body, sid="S2")
            self.reject(404, route.replace(DEVICE, "S2-D3"), method, body)
        self.reject(404, path, sid="S2", role="manager")
        self.reject(403, SECOND, "POST", body, sid="S2", role="manager")
        for route, method in ((PATH, "PUT"), (path, "PUT"), (path, "POST"), (path, "DELETE"),
                              (PATH + "/bad", "GET"), (path + "/other", "GET")):
            self.reject(404, route, method, body)

    def test_strict_payload_and_filename(self):
        original = payload()
        for invalid in (None, [], False, {}, dict(original, sha256=""), dict(original, role="operator"),
                        dict(original, deviceId=DEVICE), dict(original, stationId="S1")):
            self.reject(400, PATH, "POST", invalid)
        for key in original:
            self.reject(400, PATH, "POST", {k: v for k, v in original.items() if k != key})
        for key, values in (
            ("registerVersion", [None, "1", 0, -1, True, 1.0, []]),
            ("version", [False, -1, 0.0, "0", None, {}]),
            ("requestId", [0, None, "a"*31, "a"*33, "A"*32, "z"*32, "a"*32+"\n"]),
            ("name", ["", False, [], "a"*125+".txt", " 前.txt", "后.txt ", "虚构\t.txt", "虚构\n图.txt",
                      "示例\0.txt", "示例\u200b.txt", "a/b.txt", "上级\\资料.txt", "C:资料.txt",
                      "虚构.png", "图.txt.pdf", "资料", ".txt"]),
            ("dataUrl", [None, False, [], "data:text/plain;charset=utf-8;base64,eA==", "data:text/html;base64,eA==",
                         "data:text/plain;base64,eA==\n", "data:text/plain;base64,eB==", "data:text/plain;base64,!!"]),
        ):
            for value in values:
                with self.subTest(field=key, value=value):
                    self.reject(400, PATH, "POST", dict(original, **{key: value}))
        self.assertEqual(self.call()["items"], [])

    def test_rejects_binary_text_and_damaged_or_mislabeled_images(self):
        for content in (b"", b"\xef\xbb\xbf", b"abc\xef\xbb\xbf", b"\xfe\xff", b"abc\x00",
                        b"\xff", b"\xc0\x80", b"abc\x7f", b"\xc2\x80", b"x" * (LIMIT+1), png()):
            self.reject(400, PATH, "POST", payload(text_file(content)))
        for file in (upload(png(LIMIT+1)), upload(jpeg(),"png"), upload(png(),"jpeg"),
                     upload(png()[:-1]), upload(jpeg()[:-2],"jpeg"), upload(b"abc"),
                     dict(upload(png()), name="虚构.txt"), dict(upload(jpeg(), "jpeg"), name="虚构.png")):
            self.reject(400, PATH, "POST", payload(file))
        self.assertEqual(self.call()["items"], [])

    def test_legacy_register_edit_model_confirmation_import_and_late_replay(self):
        # 模拟只有旧登记表的库，先产生一笔历史，再按已有入口升级。
        self.db.execute("DROP TABLE assets_register_attachments")
        original = self.call(ROW)
        edit = {k: v for k, v in original.items() if k not in ("stationId", "id")}
        edit["note"] = "虚构旧版修订"
        prior = self.call(ROW, "PUT", edit)
        self.assertEqual(prior["version"], 2)
        with self.db:
            assets.initialize(self.db)
            assets.initialize(self.db)
        self.assertEqual(self.call(ROW), prior)
        self.assertEqual(self.call()["version"], 0)
        self.reject(409, PATH, "POST", payload())
        body = payload(register_version=2)
        ref = self.call(PATH, "POST", body)
        device = self.call(DEVICE)
        setting = dict(version=0, type=device["type"], manufacturer=device["manufacturer"],
                       enabled=True, note="虚构", reason="虚构登记核对")
        self.call("model-settings/" + device["model"], "PUT", setting)
        confirm = dict(version=2, model=device["model"], settingVersion=1)
        updated = self.call(ROW + "/model", "PUT", confirm)
        self.assertEqual(updated["version"], 3)
        self.reject(409, PATH, "POST", payload(version=1, register_version=2))
        sheet = list(csv.reader(io.StringIO(self.call("register/export")[2].removeprefix("\ufeff"))))
        line = next(cells for cells in sheet if cells[0] == DEVICE)
        self.assertEqual(len(line), 7)
        line[-1] = "虚构批量修订"
        out = io.StringIO(newline="")
        csv.writer(out).writerows([sheet[0], line])
        form = dict(csv=out.getvalue(), preview=True)
        preview = self.call("register/import", "POST", form)
        second = self.call(PATH, "POST", payload(upload(png()), 1, 3))
        self.assertEqual(self.call(ROW), updated)
        self.call("register/import", "POST", dict(form, preview=False, previewId=preview["previewId"]))
        self.assertEqual(self.call(ROW)["modelConfirmation"], updated["modelConfirmation"])
        self.assertEqual([row["version"] for row in self.call(ROW + "/history")], [4, 3, 2])
        self.reject(409, PATH, "POST", payload(version=2, register_version=3))
        self.db.commit()
        restored = connect()
        self.addCleanup(restored.close)
        self.db.backup(restored)
        with restored:
            assets.initialize(restored)
        before = restored.total_changes
        self.assertEqual(self.call(PATH, "POST", body, db=restored), ref)
        self.assertEqual(self.call(db=restored), dict(stationId="S1", deviceId=DEVICE,
                                                     registerVersion=4, version=2, items=[ref, second]))
        for item, content, source in ((ref, TEXT, 2), (second, png(), 3)):
            self.assertEqual(item["registerVersion"], source)
            self.assertEqual(self.call(PATH + "/" + item["id"], db=restored)[2], content)
        self.assertEqual(restored.total_changes, before)
        self.assertEqual(restored.execute("PRAGMA foreign_key_check").fetchall(), [])
        with self.assertRaises(sqlite3.IntegrityError):
            restored.execute("DELETE FROM assets_register WHERE station='S1' AND device=? AND version=2", (DEVICE,))

    def test_corrupt_bytes_metadata_and_replay_are_not_served(self):
        for source in (text_file(), upload(png()), upload(jpeg(), "jpeg")):
            body = payload(source, self.call()["version"])
            item = self.call(PATH, "POST", body)
            path = PATH + "/" + item["id"]
            raw = self.call(path)[2]
            self.db.commit()
            malformed = b"\0" * len(raw)
            for patch in (dict(content=b""), dict(content="not bytes"), dict(content=raw[:-1]),
                          dict(content=malformed), dict(size=len(raw)+1), dict(sha256="0"*64),
                          dict(name="bad.pdf"), dict(mime="image/other"),
                          dict(content=malformed, sha256=hashlib.sha256(malformed).hexdigest())):
                with self.subTest(mime=item["mime"], fields=list(patch)):
                    fields = ",".join(f"{key}=?" for key in patch)
                    self.db.execute(f"UPDATE assets_register_attachments SET {fields} WHERE id=?",
                                    [*patch.values(), item["id"]])
                    self.reject(409, path)
                    self.reject(409, PATH, "POST", body)
                    self.db.rollback()
                    self.assertEqual(self.call(path)[2], raw)
        self.db.execute("PRAGMA foreign_keys=OFF")
        self.db.execute("UPDATE assets_register_attachments SET registerVersion=77 WHERE id=?", (item["id"],))
        self.reject(409, path)
        self.reject(409, PATH)

    def test_gap_in_sequence_and_rollback(self):
        first = self.call(PATH, "POST", payload())
        self.db.commit()
        self.call(PATH, "POST", payload(version=1))
        self.db.rollback()
        self.assertEqual(self.call()["items"], [first])
        last = self.call(PATH, "POST", payload(version=1))
        self.db.execute("DELETE FROM assets_register_attachments WHERE id=?", (first["id"],))
        self.reject(409, PATH)
        self.reject(409, PATH, "POST", payload(version=2))
        self.assertEqual(self.call(PATH + "/" + last["id"])[2], TEXT)

    def test_concurrent_retries_and_competing_versions(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "sample.sqlite"
            initial = connect(file)
            try:
                self.db.backup(initial)
            finally:
                initial.close()

            def race(*requests):
                barrier = Barrier(2, timeout=5)

                def append(body):
                    db = connect(file)
                    try:
                        barrier.wait()
                        with db:
                            return self.call(PATH, "POST", body, db=db)
                    except Problem as error:
                        return error.status
                    finally:
                        db.close()

                with ThreadPoolExecutor(max_workers=2) as pool:
                    return list(pool.map(append, requests))

            first = payload()
            receipts = race(first, first)
            self.assertEqual(receipts[0], receipts[1])
            self.assertEqual(receipts[0]["version"], 1)
            results = race(payload(version=1), payload(upload(png()), 1))
            self.assertEqual(results.count(409), 1)
            saved = next(r for r in results if isinstance(r, dict))
            self.assertEqual(saved["version"], 2)
            rival = payload(version=2)
            results = race(rival, dict(rival, **text_file(b"second")))
            self.assertEqual(results.count(409), 1)
            last = next(r for r in results if isinstance(r, dict))
            reopened = connect(file)
            try:
                self.assertEqual(self.call(db=reopened)["items"], [receipts[0], saved, last])
                self.assertEqual(self.call(PATH, "POST", first, db=reopened), receipts[0])
                self.assertEqual(reopened.total_changes, 0)
            finally:
                reopened.close()


if __name__ == "__main__":
    unittest.main()
