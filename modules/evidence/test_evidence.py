"""只用内存库和程序生成的虚构色块。"""
import base64
import json
import sqlite3
import struct
import unittest
import zlib

import domain
from modules import evidence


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


def jpeg(progressive=False):
    def segment(tag, data):
        return b"\xff" + bytes([tag]) + struct.pack(">H", len(data) + 2) + data

    # 1×1 灰色色块，直流差为零，交流系数全零。
    table = b"\x01" + bytes(16)
    data = b"\xff\xd8" + segment(0xDB, b"\0" + bytes([1]) * 64)
    data += segment(0xC2 if progressive else 0xC0, bytes([8, 0, 1, 0, 1, 1, 1, 17, 0]))
    data += segment(0xC4, b"\0" + table + b"\x10" + table)
    if progressive:
        data += segment(0xDA, bytes([1, 1, 0, 0, 0, 0])) + b"\x7f"
        data += segment(0xDA, bytes([1, 1, 0, 1, 63, 0])) + b"\x7f"
    else:
        data += segment(0xDA, bytes([1, 1, 0, 0, 63, 0])) + b"\x3f"
    return data + b"\xff\xd9"


def upload(data, kind="png"):
    encoded = base64.b64encode(data).decode("ascii")
    return dict(name=f"虚构色块.{kind}", dataUrl=f"data:image/{kind};base64,{encoded}")


class EvidenceTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        with self.db:
            domain.initialize(self.db)
            self.task = domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P1"})
        evidence.initialize(self.db)

    def act(self, task, action, **fields):
        role = "operator" if action == "submit" else "reviewer"
        body = dict(action=action, version=task["version"], note="虚构巡检记录", **fields)
        return domain.change_task(self.db, "S1", task["id"], role, body, save_photos=evidence.save)

    def read(self, tid, pid, role="operator", sid="S1", method="GET"):
        return evidence.handle(self.db, method, sid, [tid, pid], {}, role, {})

    def rejected(self, status, func, *args, **kwargs):
        with self.assertRaises(domain.Problem) as context:
            func(*args, **kwargs)
        self.assertEqual(context.exception.status, status)
        self.assertTrue(str(context.exception))

    def count(self):
        return self.db.execute("SELECT count(*) FROM evidence_photos").fetchone()[0]

    def test_original_bytes_and_public_references(self):
        images = [("png", png()), ("jpeg", jpeg()), ("jpeg", jpeg(True))]
        task = self.act(self.task, "submit", photos=[upload(content, kind) for kind, content in images])
        self.assertEqual(len(task["photos"]), 3)
        self.assertEqual(task["history"][-1]["photos"], task["photos"])
        self.assertNotIn("dataUrl", json.dumps(task))
        for ref, (kind, content) in zip(task["photos"], images):
            self.assertEqual(ref, dict(id=ref["id"], name="虚构色块." + kind,
                                       mime="image/" + kind, size=len(content)))
            for role in ("operator", "reviewer", "manager"):
                name, mime, raw = self.read(task["id"], ref["id"], role)
                self.assertTrue(name.endswith(".png" if kind == "png" else ".jpg"))
                self.assertEqual((mime, raw), (ref["mime"], content))

    def test_only_previous_submission_can_be_reused(self):
        initial = self.act(self.task, "submit", photos=[upload(png()), upload(jpeg(), "jpeg")])
        first, second = initial["photos"]
        returned = self.act(initial, "return")
        keep = dict(id=second["id"])
        self.rejected(400, self.act, returned, "submit", photos=[keep, keep])
        self.rejected(400, self.act, returned, "submit", photos=[second])
        revised = self.act(returned, "submit", photos=[upload(png()), keep])
        self.assertEqual(revised["photos"][1], second)
        self.assertNotEqual(revised["photos"][0]["id"], first["id"])
        self.assertEqual(self.count(), 3)
        again = self.act(revised, "return")
        self.rejected(400, self.act, again, "submit", photos=[dict(id=first["id"])])
        cleared = self.act(again, "submit")
        self.assertFalse(cleared.get("photos"))
        again = self.act(cleared, "return")
        self.rejected(400, self.act, again, "submit", photos=[keep])
        archived = self.act(self.act(again, "submit", photos=[]), "archive")
        self.assertEqual(archived["history"][1]["photos"], initial["photos"])
        self.assertEqual(archived["history"][3]["photos"], revised["photos"])
        self.assertFalse(archived["history"][5].get("photos"))
        for ref in (first, second):
            self.assertEqual(self.read(archived["id"], ref["id"])[1], ref["mime"])

    def test_wrong_station_task_role_and_version(self):
        task = self.act(self.task, "submit", photos=[upload(png())])
        other = domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P2"})
        tid, pid = task["id"], task["photos"][0]["id"]
        self.rejected(400, self.act, other, "submit", photos=[dict(id=pid)])
        self.rejected(404, self.read, other["id"], pid)
        self.rejected(404, self.read, tid, pid, "manager", "S2")
        self.rejected(404, self.read, tid, "missing")
        self.rejected(403, self.read, tid, pid, "operator", "S2")
        self.rejected(403, self.read, tid, pid, "unknown")
        self.rejected(403, self.read, tid, pid, "manager", method="POST")
        self.rejected(409, evidence.save, self.db, "S1", tid, 3, [upload(png())])
        self.rejected(409, self.act, self.task, "submit", photos=[upload(png())])
        self.rejected(400, self.act, task, "return", photos=[])
        self.assertEqual(self.count(), 1)

    def test_limits_and_invalid_images_are_atomic(self):
        raw = png()
        good = upload(raw)
        for invalid in (None, {}, [None], [good] * 4, [dict(good, name=" ")],
                        [dict(good, name="目录/图片.png")], [dict(good, dataUrl="data:image/png;base64,无效")],
                        [upload(png(524289))], [upload(raw, "jpeg")], [upload(raw, "gif")],
                        [good, upload(raw[:-2])], [upload(raw[:-1] + b"\0")],
                        [upload(png(pixels=b"\0"))], [upload(png(pixels=b"\5abc"))],
                        [upload(jpeg()[:-3] + b"\xff\xd9", "jpeg")], [upload(jpeg()[:-1], "jpeg")]):
            self.rejected(400, self.act, self.task, "submit", photos=invalid)
            self.assertEqual(self.count(), 0)
        task = self.act(self.task, "submit", photos=[upload(png(524288))])
        self.assertEqual(task["photos"][0]["size"], 524288)

    def test_reinitialization_rollback_and_legacy_submission(self):
        self.db.execute("BEGIN IMMEDIATE")
        task = self.act(self.task, "submit", photos=[upload(png())])
        evidence.initialize(self.db)
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(self.count(), 1)
        self.db.rollback()
        self.assertEqual(self.count(), 0)
        self.rejected(404, self.read, task["id"], task["photos"][0]["id"])
        legacy = self.act(self.task, "submit")
        self.assertNotIn("photos", legacy)
        self.assertNotIn("photos", legacy["history"][-1])
