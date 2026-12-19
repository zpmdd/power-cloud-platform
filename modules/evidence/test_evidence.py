"""只用内存库和程序生成的虚构色块。"""
import base64
import json
import sqlite3
import struct
import unittest
import zlib
from hashlib import sha256
from threading import Lock
from unittest.mock import patch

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

    def assert_unavailable(self, task, pid):
        tid = self.task["id"]
        self.db.execute("UPDATE tasks SET data=? WHERE station=? AND id=?", (json.dumps(task), "S1", tid))
        before = self.db.total_changes
        self.rejected(409, evidence.require_available, self.db, "S1", tid, task)
        self.rejected(409, self.read, tid, pid)
        self.rejected(409, evidence.save, self.db, "S1", tid, task["version"] + 1,
                      [upload(png()), dict(id=pid)])
        self.assertEqual(self.db.total_changes, before)

    def test_original_bytes_and_public_references(self):
        images = [("png", png()), ("jpeg", jpeg()), ("jpeg", jpeg(True))]
        task = self.act(self.task, "submit", photos=[upload(content, kind) for kind, content in images])
        self.assertEqual(len(task["photos"]), 3)
        self.assertEqual(task["history"][-1]["photos"], task["photos"])
        self.assertNotIn("dataUrl", json.dumps(task))
        for ref, (kind, content) in zip(task["photos"], images):
            self.assertRegex(ref["id"], r"^[0-9a-f]{12}8[0-9a-f]{19}$")
            self.assertEqual(ref, dict(id=ref["id"], name="虚构色块." + kind,
                                       mime="image/" + kind, size=len(content), sha256=sha256(content).hexdigest()))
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

    def test_original_submission_and_order_are_checked_on_every_read_and_reuse(self):
        first = self.act(self.task, "submit", photos=[upload(png())])
        pid = first["photos"][0]["id"]
        again = self.act(self.act(first, "return"), "submit", photos=[upload(png()), dict(id=pid)])
        returned = self.act(again, "return")
        self.assertIsNone(evidence.require_available(self.db, "S1", returned["id"], returned))
        self.assertEqual(self.read(returned["id"], pid)[2], png())

        def changed_event(index, photos):
            history = list(returned["history"])
            history[index] = dict(history[index], photos=photos)
            return dict(returned, history=history)

        new, kept = returned["photos"]
        legacy = kept.copy()
        del legacy["sha256"]
        missing = returned.copy()
        del missing["photos"]
        for case, task in (
            ("错站", dict(returned, stationId="S2")),
            ("错单", dict(returned, id="无关工单")),
            ("缺历史", dict(returned, history=None)),
            ("顶层顺序错", dict(returned, photos=[kept, new])),
            ("缺顶层", missing),
            ("错报原始版本", changed_event(1, [])),
            ("同组重复", dict(changed_event(3, [kept, kept]), photos=[kept, kept])),
            ("退回时挂图", changed_event(2, [kept])),
            ("首次缺摘要", changed_event(1, [legacy])),
            ("末次缺摘要", dict(changed_event(3, [new, legacy]), photos=[new, legacy])),
            ("空摘要", changed_event(1, [dict(kept, sha256=None)])),
            ("大小非整数", dict(returned, photos=[new, dict(kept, size=float(len(png())))])),
            ("额外字段", changed_event(1, [dict(kept, extra=True)])),
            ("无效组", changed_event(3, None)),
            ("原件没有引用", dict(changed_event(3, []), photos=[])),
        ):
            with self.subTest(case=case):
                self.assert_unavailable(task, pid)

    def test_duplicate_generated_id_leaves_no_partial_batch(self):
        with patch.object(evidence, "new_photo_id", return_value=evidence.new_photo_id()):
            with self.assertRaises(sqlite3.IntegrityError):
                evidence.save(self.db, "S1", self.task["id"], 2, [upload(png())] * 2)
        self.assertEqual(self.count(), 0)

    def test_four_field_round_retains_both_originals_without_adding_digests(self):
        # 早期服务一次上传的两张虚构图，均没有摘要。新版混排时只给新图留摘要。
        ids = ("490636f95c104213bb9db856b3a6c4c6", "324d0458a5e247a8a9e704a267931789")
        data = (png(128), png(128, b"\0abc"))
        refs = [dict(id=pid, name="虚构色块.png", mime="image/png", size=128) for pid in ids]
        sent = self.act(self.task, "submit")
        sent["photos"] = sent["history"][1]["photos"] = refs
        self.db.execute("UPDATE tasks SET data=? WHERE station=? AND id=?", (json.dumps(sent), "S1", sent["id"]))
        for ref, raw in zip(refs, data):
            self.db.execute("INSERT INTO evidence_photos VALUES(?,?,?,?,?,?,?)",
                            ("S1", sent["id"], ref["id"], 2, ref["name"], ref["mime"], raw))
        returned = self.act(sent, "return")
        mixed = self.act(returned, "submit", photos=[dict(id=ids[1]), upload(png()), dict(id=ids[0])])
        self.assertEqual(mixed["history"][1]["photos"], refs)
        self.assertEqual(mixed["photos"][::2], refs[::-1])
        self.assertEqual(mixed["photos"][1]["sha256"], sha256(png()).hexdigest())
        again = self.act(mixed, "return")
        self.assertIsNone(evidence.require_available(self.db, "S1", sent["id"], again))
        # 即使同一编号的每处引用都被补上正确摘要，仍与同轮另一件的留存规则不符。
        for group in [again, *again["history"]]:
            for ref in group.get("photos", []):
                if ref["id"] == ids[0]:
                    ref["sha256"] = sha256(data[0]).hexdigest()
        self.assert_unavailable(again, ids[0])

    def test_missing_digest_or_unknown_id_version_blocks_resubmission(self):
        sent = self.act(self.task, "submit", photos=[upload(png())])
        returned = self.act(sent, "return")
        original, = returned["photos"]
        # 两个位置和原件行保持一致，单独考察版本位与摘要要求。
        for marker, keep in (("8", False), ("7", True), ("7", False)):
            with self.subTest(marker=marker, keep=keep):
                task = json.loads(json.dumps(returned))
                pid = original["id"][:12] + marker + original["id"][13:]
                self.db.execute("UPDATE evidence_photos SET id=?", (pid,))
                for group in (task, task["history"][1]):
                    group["photos"][0]["id"] = pid
                    if not keep:
                        del group["photos"][0]["sha256"]
                self.assert_unavailable(task, pid)

    def test_rows_must_match_the_first_version_and_all_references(self):
        sent = self.act(self.task, "submit", photos=[upload(png())])
        pid = sent["photos"][0]["id"]
        again = self.act(self.act(sent, "return"), "submit", photos=[dict(id=pid)])
        returned = self.act(again, "return")
        other = domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P2"})
        for field, wrong in (("version", 4), ("name", "虚构替换.png"), ("mime", "image/jpeg"),
                             ("id", "无关编号"), ("station", "S2"), ("task", other["id"]),
                             ("content", png()[:-1]), ("content", "非图片")):
            with self.subTest(field=field):
                self.db.execute("SAVEPOINT damaged")
                try:
                    self.db.execute(f"UPDATE evidence_photos SET {field}=?", (wrong,))
                    self.assert_unavailable(returned, pid)
                    if field == "task":
                        self.rejected(409, self.read, other["id"], pid)
                finally:
                    self.db.execute("ROLLBACK TO damaged")
                    self.db.execute("RELEASE damaged")
        self.db.execute("DELETE FROM evidence_photos")
        self.assert_unavailable(returned, pid)

    def test_no_reappearance_after_a_submission_without_photos(self):
        first = self.act(self.task, "submit", photos=[upload(png())])
        empty = self.act(self.act(first, "return"), "submit")
        final = self.act(self.act(empty, "return"), "submit")
        returned = self.act(final, "return")
        returned["photos"] = returned["history"][-2]["photos"] = first["photos"]
        self.assert_unavailable(returned, first["photos"][0]["id"])

    def test_format_rechecked_for_changed_bytes_even_when_digests_match(self):
        data = jpeg()
        sent = self.act(self.task, "submit", photos=[upload(data, "jpeg")])
        task = self.act(sent, "return")
        tid, pid = task["id"], task["photos"][0]["id"]
        # 模拟新进程。热读只复用格式结论，原件变化后即使登记摘要也被同步改写仍需验图。
        with patch.object(evidence, "_FORMATS", ((Lock(), {}),)), \
                patch.object(evidence, "verify", wraps=evidence.verify) as verify:
            for _ in range(2):
                self.assertEqual(self.read(tid, pid)[2], data)
            self.assertEqual(verify.call_count, 1)
            bad = data[:-2] + b"xx"
            self.db.execute("UPDATE evidence_photos SET content=?", (bad,))
            for group in (task, task["history"][1]):
                group["photos"][0]["sha256"] = sha256(bad).hexdigest()
            self.assert_unavailable(task, pid)
            self.assertEqual(verify.call_count, 4)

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
