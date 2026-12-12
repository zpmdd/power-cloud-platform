"""虚构图像的冷读、并发回读及原件核查。用实际格式检查次数判定，不依赖机器速度。"""
import json
import sqlite3
import unittest
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
from threading import Barrier, local
from unittest.mock import patch

from modules.evidence import images
from modules.evidence.test_evidence import jpeg, png, upload
from modules.production import photos, test_photos
from modules.production.test_photos import original, path, submit
from modules.production.test_production import request


class PhotoFormatsTest(unittest.TestCase):
    reject = test_photos.ProductionPhotosTest.reject
    review = test_photos.ProductionPhotosTest.review

    def setUp(self):
        test_photos.ProductionPhotosTest.setUp(self)
        self.cache = OrderedDict()
        cold = patch.object(photos, "_verified_formats", self.cache)
        cold.start()
        self.addCleanup(cold.stop)

    def test_only_new_jpeg_needs_parsing_and_history_is_always_checked(self):
        url = path(self.task) + "/submissions"
        first, second = jpeg(), jpeg(progressive=True)
        with patch.object(images.jpeg, "verify", wraps=images.jpeg.verify) as verify:
            sent = request(self.db, url, submit(1, upload(first, "jpeg")))
            old, = sent["history"][1]["photos"]
            self.review(sent)
            revised = request(self.db, url, submit(3, upload(second, "jpeg"), {"id": old["id"]}))
            new, kept = revised["history"][3]["photos"]
            self.assertEqual(kept, old)
            self.assertEqual(request(self.db, path(sent)), revised)
            self.assertEqual(request(self.db, original(sent, new))[2], second)
            self.assertEqual(request(self.db, original(sent, old), role="reviewer")[2], first)
            self.reject(403, original(sent, old), sid="S2")
            self.reject(404, original(sent, old), sid="S2", role="manager")
            self.assertEqual(verify.call_count, 2)
            self.assertEqual(dict(self.cache), {("image/jpeg", sha256(raw).hexdigest()): None
                                                for raw in (first, second)})
            revised["history"][3]["photos"].reverse()
            self.db.execute("UPDATE production_tasks SET history=?", (json.dumps(revised["history"]),))
            self.reject(409, original(sent, new))
            self.reject(409, path(sent) + "/actions", dict(action="archive", version=4), "reviewer")

    def test_concurrent_cold_read_verifies_each_original_once(self):
        payloads = (jpeg(), jpeg(progressive=True))
        task = request(self.db, path(self.task) + "/submissions",
                       submit(1, *(upload(data, "jpeg") for data in payloads)))
        self.cache.clear()
        self.assertEqual(request(self.db, "tasks"), [task])
        self.assertFalse(self.cache)
        script = "\n".join(self.db.iterdump())
        # 两个独立连接都已查到未命中，才允许开始首次解析。
        start = Barrier(2, timeout=5)
        state = local()
        known = photos._known_format

        def lookup(key):
            hit = known(key)
            if not getattr(state, "ready", False):
                state.ready = True
                self.assertFalse(hit)
                start.wait()
            return hit

        def read(ref):
            with closing(sqlite3.connect(":memory:")) as db:
                db.row_factory = sqlite3.Row
                db.executescript(script)
                return request(db, original(task, ref))[2]

        with patch.object(images.jpeg, "verify", wraps=images.jpeg.verify) as verify:
            with patch.object(photos, "_known_format", lookup), ThreadPoolExecutor(max_workers=2) as workers:
                self.assertEqual(tuple(workers.map(read, task["history"][1]["photos"])), payloads)
            self.assertEqual(request(self.db, path(task)), task)
            self.assertEqual(self.review(task, "archive")["status"], "archived")
            self.assertEqual(verify.call_count, 2)

    def test_hot_digest_never_approves_changed_bytes_or_bad_metadata(self):
        raw = jpeg()
        task = request(self.db, path(self.task) + "/submissions", submit(1, upload(raw, "jpeg")))
        ref, = task["history"][1]["photos"]
        url = original(task, ref)
        self.assertEqual(request(self.db, url)[2], raw)
        expected_cache = dict(self.cache)
        damaged = raw[:-1] + b"\0"
        # 先保留原摘要但替换同长度内容，再连同登记摘要与历史一起替换。
        self.db.execute("UPDATE production_photos SET content=?", (damaged,))
        self.reject(409, url)
        bad_digest = sha256(damaged).hexdigest()
        self.db.execute("UPDATE production_photos SET sha256=?", (bad_digest,))
        task["history"][1]["photos"] = [dict(ref, sha256=bad_digest)]
        self.db.execute("UPDATE production_tasks SET history=?", (json.dumps(task["history"]),))
        with patch.object(images.jpeg, "verify", wraps=images.jpeg.verify) as verify:
            self.reject(409, url)
            self.assertTrue(request(self.db, path(task))["photosUnavailable"])
            self.assertEqual(verify.call_count, 2)
        self.assertEqual(dict(self.cache), expected_cache)

        # 已通过 JPEG 的字节不能作为 PNG 复用。即使库和历史同名，仍逐次核验名称。
        self.db.execute("UPDATE production_photos SET content=?,sha256=?", (raw, ref["sha256"]))
        for change in (dict(mime="image/png"), dict(size=len(raw) + 1), dict(name=".."),
                       dict(name="../图.jpg"), dict(name="C:图.jpg"), dict(name="虚构\\图.jpg"),
                       dict(name=" 图.jpg"), dict(name="图" * 101)):
            with self.subTest(change=change):
                altered = dict(ref, **change)
                task["history"][1]["photos"] = [altered]
                self.db.execute("UPDATE production_tasks SET history=?", (json.dumps(task["history"]),))
                self.db.execute("UPDATE production_photos SET name=:name,mime=:mime,size=:size", altered)
                self.assertTrue(request(self.db, path(task))["photosUnavailable"])
                self.reject(409, url)
                self.reject(409, path(task) + "/actions", dict(action="archive", version=2), "reviewer")
        self.assertEqual(dict(self.cache), expected_cache)
        task["history"][1]["photos"] = [ref]
        self.db.execute("UPDATE production_tasks SET history=?", (json.dumps(task["history"]),))
        self.db.execute("UPDATE production_photos SET name=:name,mime=:mime,size=:size", ref)
        self.assertEqual(request(self.db, url)[2], raw)

    def test_bounded_cache_evicts_oldest_then_validates_it_again(self):
        with patch.object(photos, "_FORMAT_LIMIT", 2):
            originals = []
            for index in range(3):
                if index == 2:
                    request(self.db, originals[0][0])  # 首图刚被使用，应先淘汰第二张。
                raw = png(pixels=bytes([0, 11, 12, index]))
                task = request(self.db, "tasks", dict(planId="S1-PP1"))
                sent = request(self.db, path(task) + "/submissions", submit(1, upload(raw)))
                ref, = sent["history"][1]["photos"]
                originals.append((original(task, ref), raw))
            self.assertEqual(len(self.cache), 2)
            with patch.object(images, "decode", wraps=images.decode) as decode:
                for i in (0, 2, 1, 1):
                    url, data = originals[i]
                    self.assertEqual(request(self.db, url)[2], data)
                self.assertEqual(decode.call_count, 1)
            self.assertEqual(len(self.cache), 2)
