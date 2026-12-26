"""只用程序生成的虚构色块，核对生产工单原件、提交历史和复核事务。"""
import base64
import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection
from secrets import token_hex
from threading import Barrier

import database
import testkit
from domain import Problem, _snapshot_digest
from identity import test_business
from modules import production
from modules.evidence.test_evidence import jpeg, png, upload
from modules.production.test_production import request


def raw_task(case, task):
    raw = task.copy()
    revision = raw.pop("taskRevision")
    case.assertEqual(revision, _snapshot_digest(raw))
    return raw


def submit(version, *photos):
    body = dict(action="submit", version=version, note="虚构填报", itemResults={"summary": "已整理"})
    if photos:
        body["photos"] = list(photos)
    return body


def path(task):
    return "tasks/" + task["id"]


def original(task, ref):
    return path(task) + "/photos/" + ref["id"]


class ProductionPhotosTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        production.initialize(self.db)
        self.db.begin_write()
        self.task = request(self.db, "tasks", dict(planId="S1-PP1"))

    def reject(self, status, *args, **kwargs):
        before = testkit.contents(self.db)
        with self.assertRaises(Problem) as caught:
            request(self.db, *args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertEqual(testkit.contents(self.db), before)
        return str(caught.exception)

    def review(self, task, action="return"):
        body = dict(action=action, version=task["version"], note="虚构复核")
        return request(self.db, path(task) + "/actions", body, "reviewer")

    def test_ordered_originals_return_reuse_and_omission(self):
        first, second = png(), png(pixels=b"\0\x01\x02\x03")
        self.assertEqual(len(first), len(second))
        url = path(self.task) + "/submissions"
        files = [dict(upload(first), name=" \t" + "图" * 100 + " "), upload(second), upload(jpeg(), "jpeg")]
        task = request(self.db, url, submit(1, *files))
        self.assertEqual(task["status"], "submitted")
        initial = task["history"]
        refs = initial[1]["photos"]
        self.assertEqual(len(refs), 3)
        self.assertEqual(len({p["id"] for p in refs}), 3)
        for ref, data, name, kind in zip(refs, (first, second, jpeg()), files, ("png", "png", "jpeg")):
            self.assertRegex(ref["id"], r"^[a-f0-9]{32}$")
            self.assertEqual(ref, dict(id=ref["id"], name=name["name"].strip(), mime="image/" + kind,
                                       size=len(data), sha256=sha256(data).hexdigest()))
            self.assertEqual(request(self.db, original(task, ref))[1:], (ref["mime"], data))

        self.review(task)
        reuse = {"id": refs[1]["id"]}
        self.reject(400, url, submit(3, reuse, reuse))
        changed = request(self.db, url, submit(3, reuse, upload(first), {"id": refs[0]["id"]}))
        kept, new, last = changed["history"][-1]["photos"]
        self.assertEqual((kept, last), (refs[1], refs[0]))
        self.assertEqual(new["name"], kept["name"])
        self.assertNotEqual(new["sha256"], kept["sha256"])
        self.assertNotIn(new["id"], [r["id"] for r in refs])
        self.assertEqual(self.db.execute("SELECT count(*) FROM production_photos").fetchone()[0], 4)
        self.assertEqual(self.db.execute("SELECT count(*) FROM production_photo_refs").fetchone()[0], 6)
        self.assertEqual(changed["history"][:2], initial)
        self.review(changed)
        self.reject(400, url, submit(5, {"id": refs[2]["id"]}))
        empty = request(self.db, path(task) + "/actions", submit(5))
        self.assertNotIn("photos", empty["history"][-1])
        self.review(empty)
        self.reject(400, url, submit(7, reuse))
        final = self.review(request(self.db, url, submit(7, upload(second))), "archive")
        self.assertEqual(final["history"][:4], changed["history"])
        self.assertEqual(final["version"], 9)
        self.assertEqual(request(self.db, path(task)), final)
        self.assertEqual(request(self.db, original(task, refs[2]))[2], jpeg())
        self.reject(409, url, submit(9, upload(first)))

    def test_only_dedicated_submission_accepts_valid_groups(self):
        url = path(self.task) + "/submissions"
        file = upload(png())
        for bad in (None, [], {}, [file] * 4, [None], [file, {}], [dict(id=[])],
                    [dict(file, id="a" * 32)], [dict(file, name="图" * 101)],
                    [dict(file, name="../图")], [dict(file, name=" ")], [dict(file, name="C:虚构图")],
                    [upload(png(), "jpeg")], [upload(jpeg(), "png")], [upload(b"")],
                    [file, upload(b"bad")], [upload(png(512 * 1024 + 1))]):
            with self.subTest(bad=type(bad).__name__):
                self.reject(400, url, dict(submit(1), photos=bad))
        self.reject(400, url, submit(1))
        self.reject(400, url + "?version=1", submit(1, file))
        self.reject(400, path(self.task) + "/actions", submit(1, file))
        self.reject(400, url, dict(submit(1, file), action="archive"), "reviewer")
        self.reject(400, url, dict(submit(1, file), itemResults={}))
        self.reject(400, url, dict(submit(1, file), note="  "))
        self.reject(400, url, submit(True, file))
        for role in ("manager", "reviewer"):
            self.reject(403, url, submit(1, file), role)
        self.reject(403, url, submit(1, file), sid="S2")
        self.reject(404, "tasks/missing/submissions", submit(1, file))
        self.assertEqual(request(self.db, path(self.task)), self.task)
        multi = request(self.db, "tasks", dict(planId="S1-PP2"))
        self.reject(400, path(multi) + "/submissions", submit(1, file))
        results = dict(attendees=0, record="已整理")
        done = request(self.db, path(multi) + "/submissions", dict(submit(1, file), itemResults=results))
        self.assertEqual(done["history"][-1]["itemResults"], results)
        self.assertEqual(done["itemResults"], results)

    def test_same_name_different_tasks_and_station_scope(self):
        other = request(self.db, "tasks", dict(planId="S1-PP1"))
        task = request(self.db, path(self.task) + "/submissions", submit(1, upload(png())))
        ref, = task["history"][-1]["photos"]
        url = original(task, ref)
        for role in ("manager", "reviewer", "operator"):
            self.assertEqual(request(self.db, url, role=role)[2], png())
        self.reject(403, url, sid="S2")
        self.reject(404, url, sid="S2", role="manager")
        self.reject(400, url + "?download=1")
        self.reject(404, original(other, ref))
        self.reject(400, path(other) + "/submissions", submit(1, dict(id=ref["id"])))
        foreign = request(self.db, path(other) + "/submissions", submit(1, upload(png())))
        self.review(foreign)
        self.reject(400, path(other) + "/submissions", submit(3, upload(png()), dict(id=ref["id"])))
        self.reject(409, path(task) + "/submissions", submit(1, upload(png())))
        self.reject(409, path(task) + "/submissions", submit(2, upload(png())))

    def test_legacy_upgrade_and_late_failure_use_the_outer_transaction(self):
        # 用新连接重读表目录，模拟尚未启用附图的历史业务库。
        self.db.commit()
        self.db._query("DROP TABLE production_photo_refs")
        self.db._query("DROP TABLE production_photos")
        self.db = testkit.module_db(self, self.db.config)
        self.assertFalse({"production_photo_refs", "production_photos"} & self.db.tables())
        history = [dict(action="assign", role="operator", at="2026-11-01T10:30:00+08:00")]
        self.db.execute("UPDATE production_tasks SET history=?", (json.dumps(history),))
        original_rows = list(self.db.execute("SELECT * FROM production_tasks"))
        for _ in range(2):
            production.initialize(self.db)
            self.assertEqual(list(self.db.execute("SELECT * FROM production_tasks")), original_rows)
        self.assertTrue({"production_photo_refs", "production_photos"} <= self.db.tables())
        plain = request(self.db, path(self.task) + "/actions", dict(action="submit", version=1, note="旧单"))
        self.assertEqual(plain["history"][0], history[0])
        self.assertNotIn("photos", plain["history"][1])
        returned = self.review(plain)
        testkit.reject_write(self.db, "stop_task", "production_tasks", update=True)
        before = testkit.contents(self.db)
        with self.assertRaises(database.IntegrityError):
            request(self.db, path(plain) + "/submissions", submit(3, upload(png())))
        self.assertEqual(testkit.contents(self.db), before)
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(request(self.db, path(plain)), returned)
        testkit.allow_write(self.db, "stop_task")
        done = request(self.db, path(plain) + "/submissions", submit(3, upload(png())))
        production.initialize(self.db)
        self.assertEqual(request(self.db, path(plain)), done)
        self.assertEqual(done["history"][:3], returned["history"])

    def test_damaged_history_or_original_is_isolated_and_blocks_batch(self):
        bad = request(self.db, path(self.task) + "/submissions", submit(1, upload(png()), upload(jpeg(), "jpeg")))
        good = request(self.db, "tasks", dict(planId="S1-PP1"))
        good = request(self.db, path(good) + "/actions", submit(1))
        first, second = bad["history"][-1]["photos"]
        batch = dict(items=[dict(id=t["id"], version=2) for t in (good, bad)], action="archive")
        for changed in (None, [], {}, [None], [first], [second, first], [first, first],
                        [dict(first, id=[]), second], [dict(first, size=float(first["size"])), second],
                        [dict(first, name="已改名"), second], [dict(first, sha256="1" * 64), second]):
            history = bad["history"][:-1] + [dict(bad["history"][-1], photos=changed)]
            self.db.execute("UPDATE production_tasks SET history=? WHERE id=?", (json.dumps(history), bad["id"]))
            self.assertTrue(request(self.db, path(bad))["photosUnavailable"])
            self.reject(409, path(bad) + "/actions", dict(action="archive", version=2), "reviewer")
        self.db.execute("UPDATE production_tasks SET history=? WHERE id=?", (json.dumps(bad["history"]), bad["id"]))
        for sql in ("UPDATE production_photos SET content=?", "UPDATE production_photos SET name='重命名'",
                    "DELETE FROM production_photo_refs", "UPDATE production_photo_refs SET version=4"):
            with self.subTest(sql=sql):
                self.db.execute("SAVEPOINT damage")
                self.db.execute(sql, (png(pixels=b"\0\x01\x02\x03"),) if "?" in sql else ())
                self.assertTrue(request(self.db, path(bad))["photosUnavailable"])
                self.assertEqual(request(self.db, "tasks"), [good, dict(raw_task(self, bad), photosUnavailable=True)])
                self.assertEqual(request(self.db)["tasks"], [good, dict(raw_task(self, bad), photosUnavailable=True)])
                self.reject(409, original(bad, first))
                self.assertIn("第 2 项", self.reject(409, "review", batch, "reviewer"))
                self.reject(409, path(bad) + "/actions", dict(action="return", version=2, note="退回"), "reviewer")
                self.assertEqual(self.review(good, "archive")["status"], "archived")
                self.db.execute("ROLLBACK TO damage")
                self.db.execute("RELEASE damage")
        self.assertEqual(request(self.db, path(bad)), bad)
        self.assertEqual(len(request(self.db, "review", batch, "reviewer")["tasks"]), 2)

    def test_lost_references_and_damaged_public_fields_are_not_reconstructed(self):
        done = request(self.db, path(self.task) + "/submissions", submit(1, upload(png())))
        event = done["history"][-1]
        ref, = event["photos"]
        without = {k: v for k, v in event.items() if k != "photos"}
        for damaged in (without, dict(event, photos=[dict(ref, dataUrl="虚构错位字段")])):
            raw = json.dumps([done["history"][0], damaged])
            self.db.execute("UPDATE production_tasks SET history=?", (raw,))
            task = request(self.db, path(done))
            self.assertTrue(task["photosUnavailable"])
            self.assertEqual(task["history"][-1], without)
            self.assertEqual(request(self.db, "tasks"), [task])
            self.assertEqual(self.db.execute("SELECT history FROM production_tasks").fetchone()[0], raw)
            self.reject(409, path(done) + "/actions", dict(action="archive", version=2), "reviewer")

        # 模拟原件与登记摘要一致，但实际已不是有效图片。详情、读图及正式审核要复验格式。
        broken = png()[:-1]
        ref.update(size=len(broken), sha256=sha256(broken).hexdigest())
        self.db.execute("UPDATE production_tasks SET history=?", (json.dumps(done["history"]),))
        self.db.execute("UPDATE production_photos SET content=?,size=?,sha256=?",
                        (broken, ref["size"], ref["sha256"]))
        self.assertTrue(request(self.db, path(done))["photosUnavailable"])
        self.reject(409, original(done, ref))
        self.reject(409, path(done) + "/actions", dict(action="archive", version=2), "reviewer")


class ProductionPhotoHttpTest(unittest.TestCase):
    # 复用独立回环服务和随机虚构身份，账号模式的管理者仅分配了 S2。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request
    base = "/stations/S1/production/"

    def exchange(self, role, url, body=None, method="GET"):
        headers = dict(self.headers[role])
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request(method, "/api" + url, body, headers)
            response = client.getresponse()
            return response.status, response.headers, response.read()

    def image(self, role, url, data, mime="image/png"):
        status, headers, content = self.exchange(role, url)
        self.assertEqual(status, 200)
        self.assertEqual(content, data)
        self.assertEqual(headers.get_content_type(), mime)
        self.assertEqual(headers["Cache-Control"], "no-store")
        digest = base64.b64encode(sha256(data).digest()).decode("ascii")
        self.assertEqual(headers["Content-Digest"], f"sha-256=:{digest}:")

    def test_two_modes_restart_activity_missing_original_and_healthy_review(self):
        data = png(512 * 1024)
        for demo in (True, False):
            storage = self.demo if demo else self.business
            purpose = "demo" if demo else "business"
            with self.subTest(demo=demo), self.service(demo=demo):
                tasks = self.base + "tasks"
                self.assertEqual(self.request("reviewer", tasks), [])
                issued = self.request("operator", tasks, dict(planId="S1-PP1"))
                url = self.base + path(issued)
                body = submit(1, upload(data), upload(jpeg(), "jpeg"))
                self.request("operator", url + "/actions", submit(1, upload(png(50000))), 400)
                self.request("reviewer", url + "/submissions", body, 403)
                task = self.request("operator", url + "/submissions", body)
                self.request("operator", url + "/submissions", body, 409)
                first, second = task["history"][1]["photos"]
                png_url = self.base + original(task, first)
                jpg_url = self.base + original(task, second)
                self.image("reviewer", png_url, data)
                self.image("operator", jpg_url, jpeg(), "image/jpeg")
                self.request("operator", png_url.replace("/S1/", "/S2/"), status=403)
                self.request("manager", png_url.replace("/S1/", "/S2/"), status=404)
                if demo:
                    self.image("manager", png_url, data)
                else:
                    self.request("manager", png_url, status=403)
                    self.request(None, png_url, status=401)
                self.request("reviewer", url + "/actions", dict(action="return", note="请补充", version=2))
                redo = submit(3, {"id": second["id"]}, upload(png()))
                revised = self.request("operator", url + "/submissions", redo)
                self.assertEqual(revised["history"][3]["photos"][0], second)
                self.assertEqual(revised["history"][:2], task["history"])
                self.assertEqual(self.request("reviewer", url), revised)

            with self.subTest(restart=demo), self.service(demo=demo):
                self.assertEqual(self.request("reviewer", url), revised)
                self.image("reviewer", png_url, data)
                self.image("reviewer", jpg_url, jpeg(), "image/jpeg")
                # 恢复演练只移除第一轮的原件，最新一轮仍完整。
                with database.session(storage, purpose, write=True) as db:
                    events = db.execute("""SELECT action,version,actorId IS NOT NULL FROM activity_records
                        WHERE resource='production' AND subjectId=? ORDER BY id""", (task["id"],)).fetchall()
                    self.assertEqual(events, [(label, i, not demo) for i, label in enumerate(
                        ["下达生产任务", "提交生产结果", "退回生产结果", "提交生产结果"], 1)])
                    # 仅在这个隔离连接制作原件缺失、引用仍在的异常样本。
                    db._query("SET SESSION FOREIGN_KEY_CHECKS=0")
                    try:
                        removed = db.execute("DELETE FROM production_photos WHERE id=?", (first["id"],))
                        self.assertEqual(removed.rowcount, 1)
                    finally:
                        db._query("SET SESSION FOREIGN_KEY_CHECKS=1")
                    self.assertTrue(testkit.orphans(db))
                self.assertEqual(self.request("operator", url), dict(raw_task(self, revised), photosUnavailable=True))
                self.request("reviewer", png_url, status=409)
                self.request("reviewer", url + "/actions", dict(action="archive", version=4), 409)
                good = self.request("operator", tasks, dict(planId="S1-PP1"))
                healthy = self.base + path(good)
                self.request("operator", healthy + "/submissions", submit(1, upload(png())))
                batch = dict(action="archive", items=[dict(id=good["id"], version=2), dict(id=task["id"], version=4)])
                error = self.request("reviewer", self.base + "review", batch, 409)
                self.assertIn("第 2 项", error["error"])
                self.assertEqual(self.request("reviewer", healthy)["status"], "submitted")
                saved = self.request("reviewer", healthy + "/actions", dict(action="archive", version=2))
                self.assertEqual(saved["status"], "archived")
                self.assertEqual(self.request("reviewer", tasks + "?status=archived"), [saved])
                report = self.request("reviewer", "/stations/S1/inspections/execution"
                                      "?year=2026&startMonth=11&endMonth=11&taskType=production")
                counts = report["groups"][0]["summary"]["byStatus"]
                self.assertEqual((counts["submitted"], counts["archived"]), (1, 1))
                with database.session(storage, purpose) as db:
                    self.assertEqual(db.execute("SELECT count(*) FROM activity_records").fetchone()[0], 7)

    def test_commit_failure_and_same_version_race(self):
        with self.service(demo=True):
            task = self.request("operator", self.base + "tasks", dict(planId="S1-PP1"))
            url = self.base + path(task)
            body = submit(1, upload(png()))
            with database.session(self.demo, "demo", write=True) as db:
                testkit.reject_write(db, "stop_log", "activity_records")
            self.request("operator", url + "/submissions", body, 503)
            self.assertEqual(self.request("operator", url), task)
            with database.session(self.demo, "demo", write=True) as db:
                self.assertEqual(db.execute("SELECT count(*) FROM production_photos").fetchone()[0], 0)
                self.assertEqual(db.execute("SELECT count(*) FROM production_photo_refs").fetchone()[0], 0)
                testkit.allow_write(db, "stop_log")
            ready = Barrier(2, timeout=5)

            def send():
                ready.wait()
                return self.exchange("operator", url + "/submissions", body, "POST")[0]

            with ThreadPoolExecutor(max_workers=2) as pool:
                writes = [pool.submit(send) for _ in range(2)]
                self.assertCountEqual([job.result() for job in writes], [200, 409])
            self.assertEqual(self.request("operator", url)["version"], 2)
            with database.session(self.demo, "demo") as db:
                self.assertEqual(db.execute("SELECT count(*) FROM production_photos").fetchone()[0], 1)
                self.assertEqual(db.execute("SELECT count(*) FROM production_photo_refs").fetchone()[0], 1)
                self.assertEqual(db.execute("SELECT count(*) FROM activity_records").fetchone()[0], 2)

    def test_trial_station_shared_project_never_shares_images(self):
        with self.service(demo=True):
            catalog = "/stations/S1/sites/trials"
            station = self.request("operator", catalog, dict(name="附图演练", capacityMW=1.25,
                                                            projectMode="shared", requestId=token_hex(16)))
            sid = station["stationId"]
            base = f"/stations/{sid}/production/"
            task = self.request("operator", base + "tasks", dict(planId=sid + "-PP1"))
            self.assertEqual(task["project"], station["project"])
            done = self.request("operator", base + path(task) + "/submissions", submit(1, upload(png())))
            ref, = done["history"][1]["photos"]
            url = base + original(done, ref)
            self.image("reviewer", url, png())
            self.request("operator", self.base + original(done, ref), status=404)
            state = dict(ownerAlias="业主（虚构）", description="附图演练（虚构）", status="inactive", version=1)
            self.assertEqual(self.exchange("operator", catalog + "/" + sid, state, "PUT")[0], 200)
            for role in ("operator", "reviewer", "manager"):
                self.request(role, url, status=403)
            state.update(status="active", version=2)
            self.assertEqual(self.exchange("operator", catalog + "/" + sid, state, "PUT")[0], 200)
            self.image("manager", url, png())
            self.assertEqual(self.request("reviewer", base + path(task)), done)
        with self.service(demo=False):
            self.request("operator", url, status=403)
