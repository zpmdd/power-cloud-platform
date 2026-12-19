"""巡检结果与虚构图片在同一事务中保存。通过本机 HTTP 核对二进制与历史。"""
import base64
import json
import sqlite3
import struct
import sys
import unittest
import zlib
from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
from identity import AccountDirectory, test_business
from modules.evidence.test_evidence import png, upload

if __package__:
    from . import test_inspection_forms
else:
    import test_inspection_forms


def sample(side=2):
    """生成纯色 RGB 试样。使用不压缩的 IDAT 使报文上限测试可复现。"""
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    header = struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0)
    rows = (b"\0" + b"\x12\x73\x87" * side) * side
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(rows, 0)) + chunk(b"IEND", b""))


def photo(side=2):
    url = "data:image/png;base64," + base64.b64encode(sample(side)).decode("ascii")
    return dict(name="虚构样例.png", dataUrl=url)


class InspectionPhotoTest(unittest.TestCase):
    form = test_inspection_forms.InspectionFormTest
    setUp = form.setUp
    start_server = form.start_server
    stop_server = staticmethod(form.stop_server)
    request = form.request
    get = form.get
    assign = form.assign
    action = form.action
    tasks = form.tasks

    def submit(self, task, status=200, **arguments):
        answers = [dict(itemId=i["id"], value=i["example"]) for i in task.get("inspectionItems", [])]
        if answers:
            arguments["answers"] = answers
        return self.action(task, "submit", status, **arguments)

    def download(self, path, role="reviewer"):
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request("GET", "/api/stations" + path, headers={"X-Demo-Role": role})
            response = client.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers.get_content_type(), "image/png")
            self.assertEqual(response.headers.get_content_disposition(), "attachment")
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            return response.read()

    def test_revision_reuses_last_submit_only(self):
        task, other = self.assign(), self.assign()
        submitted = self.submit(task, photos=[photo(), photo(3)])
        self.assertNotIn("dataUrl", json.dumps(submitted))
        first, second = submitted["photos"]
        self.assertEqual(first, dict(id=first["id"], name="虚构样例.png", mime="image/png",
                                    size=len(sample()), sha256=sha256(sample()).hexdigest()))
        pid = first["id"]
        base = "/S1/evidence/" + task["id"] + "/"
        self.assertEqual(self.download(base + pid), sample())
        self.get(base.replace("/S1/", "/S2/") + pid, status=403)
        self.get(base.replace("/S1/", "/S2/") + pid, role="manager", status=404)
        self.get("/S1/evidence/" + other["id"] + "/" + pid, status=404)
        self.submit(other, status=400, photos=[dict(id=pid)])
        self.action(submitted, "return", status=400, photos=[])
        returned = self.action(submitted, "return")
        self.submit(returned, status=400, photos=[dict(id=pid)] * 2)
        revised = self.submit(returned, photos=[photo(4), dict(id=pid)])
        self.assertEqual(revised["photos"][1], first)
        self.assertEqual(revised["history"][1]["photos"], [first, second])
        self.assertEqual(revised["history"][3]["photos"], revised["photos"])
        rework = self.action(revised, "return")
        self.submit(rework, status=400, photos=[dict(id=second["id"])])
        cleared = self.submit(rework)
        self.assertEqual(cleared["photos"], [])
        self.assertEqual(cleared["history"][-1]["photos"], [])
        last = self.action(cleared, "return")
        self.submit(last, status=400, photos=[dict(id=pid)])
        final = self.submit(last, photos=[photo(5)])
        self.action(final, "archive", status=400, photos=[])
        done = self.action(final, "archive")
        self.assertEqual(done["photos"], final["photos"])
        self.submit(done, status=409, photos=[photo()])
        self.stop_server(self.server)
        self.start_server()
        self.assertIn(done, self.get(self.tasks))
        self.assertEqual(self.download(base + second["id"], "manager"), sample(3))
        self.assertEqual(self.download(base + done["photos"][0]["id"]), sample(5))

    def test_photo_and_answers_roll_back_together(self):
        task = self.assign()
        for invalid in (None, [photo()] * 4, [photo(), dict(id="")],
                        [photo(420)], [dict(name="虚构样例.png", dataUrl="")]):
            self.submit(task, status=400, photos=invalid)
        with closing(sqlite3.connect(self.db)) as db, db:
            self.assertEqual(db.execute("SELECT count(*) FROM evidence_photos").fetchone()[0], 0)
            db.execute("""CREATE TRIGGER abort_write BEFORE UPDATE ON tasks
                          BEGIN SELECT RAISE(ABORT, '测试事务回滚'); END""")
        self.submit(task, status=503, photos=[photo()])
        self.assertEqual(self.get(self.tasks), [task])
        with closing(sqlite3.connect(self.db)) as db, db:
            self.assertEqual(db.execute("SELECT count(*) FROM evidence_photos").fetchone()[0], 0)
            db.execute("DROP TRIGGER abort_write")
            db.execute("""CREATE TRIGGER abort_second BEFORE INSERT ON evidence_photos
                          WHEN EXISTS(SELECT 1 FROM evidence_photos)
                          BEGIN SELECT RAISE(ABORT, '虚构第二张写入异常'); END""")
        self.submit(task, status=503, photos=[photo(), photo(3)])
        self.assertEqual(self.get(self.tasks), [task])
        with closing(sqlite3.connect(self.db)) as db, db:
            self.assertEqual(db.execute("SELECT count(*) FROM evidence_photos").fetchone()[0], 0)
            db.execute("DROP TRIGGER abort_second")
        self.submit(task, photos=[photo()])
        self.submit(task, status=409, photos=[photo()])
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM evidence_photos").fetchone()[0], 1)

    def test_legacy_task_with_three_photos(self):
        task = self.request("POST", self.tasks, {"planId": "S1-P1"})
        photos = [photo(side) for side in (301, 302, 303)]
        self.assertGreater(len(json.dumps(photos)), 1024 * 1024)
        saved = self.submit(task, photos=photos)
        self.assertEqual(len(saved["photos"]), 3)
        self.assertNotIn("answers", saved)
        self.assertEqual(self.action(saved, "archive")["history"][1]["photos"], saved["photos"])


class InspectionOriginalTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def action(self, task, action, status=200, **fields):
        path = f"{test_business.TASKS}/{task['id']}/actions"
        body = dict(action=action, version=task["version"], note="虚构巡检填报", **fields)
        return self.request("operator" if action == "submit" else "reviewer", path, body, status)

    def original(self, task, ref, expected=None, role="reviewer", status=200):
        path = f"/api/stations/S1/evidence/{task['id']}/{ref['id']}"
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request("GET", path, headers=self.headers[role])
            reply = client.getresponse()
            raw = reply.read()
            self.assertEqual(reply.status, status)
            if status == 200:
                self.assertEqual(raw, expected)
            else:
                self.assertNotIn("Content-Digest", reply.headers)
                self.assertNotIn("Content-Disposition", reply.headers)
                self.assertEqual(reply.headers.get_content_type(), "application/json")
                self.assertEqual(set(json.loads(raw)), {"error"})
                for field in ("id", "name", "sha256"):
                    if field in ref:
                        self.assertNotIn(ref[field], json.loads(raw)["error"])

    def test_legacy_and_new_in_one_round_survive_restart_and_revocation(self):
        old, new = png(128), png(128, pixels=b"\0\xab\x29\x13")
        for demo in (True, False):
            with self.subTest(demo=demo):
                with self.service(demo=demo):
                    task = self.request("operator", test_business.TASKS, dict(planId="S1-P1"))
                    sent = self.action(task, "submit", photos=[upload(old)])
                    # 仅在临时库模拟旧版写入，任务与历史都只有四字段。
                    for record in (sent, sent["history"][1]):
                        del record["photos"][0]["sha256"]
                    with closing(sqlite3.connect(self.demo if demo else self.business)) as db, db:
                        db.execute("UPDATE tasks SET data=? WHERE station=? AND id=?",
                                   (json.dumps(sent), "S1", task["id"]))
                    legacy, = sent["photos"]
                    self.original(sent, legacy, old)
                    returned = self.action(sent, "return")
                    revised = self.action(returned, "submit", photos=[upload(new), dict(id=legacy["id"])])
                    added, kept = revised["photos"]
                    self.assertEqual(kept, legacy)
                    self.assertEqual(added["sha256"], sha256(new).hexdigest())
                    self.assertEqual(revised["history"][1], sent["history"][1])
                    self.assertEqual(revised["history"][3]["photos"], [added, legacy])

                with self.service(demo=demo):
                    self.assertEqual(self.request("operator", test_business.TASKS), [revised])
                    self.original(revised, added, new)
                    self.original(revised, legacy, old)
                    returned = self.action(revised, "return")
                    cleared = self.action(returned, "submit")
                    archived = self.action(cleared, "archive")
                    detail = self.request("reviewer", f"/stations/S1/inspections/{task['id']}/history")
                    self.assertEqual(detail["history"], archived["history"])
                    self.assertEqual([e.get("photos") for e in detail["history"] if e["action"] == "submit"],
                                     [[legacy], [added, legacy], []])
                    self.original(archived, legacy, old)
                    self.original(archived, added, new)
                    if not demo:
                        directory = AccountDirectory(self.accounts)
                        actor, = [a for a in directory.list() if a["role"] == "reviewer"]
                        directory.update(actor["actorId"], actor["version"], enabled=False)
                        self.original(archived, legacy, status=401)
                        self.original(archived, added, status=401)
                        self.original(archived, added, new, role="operator")

    def test_same_name_same_size_swap_and_missing_original_stop_read_and_reuse(self):
        initial, swapped = png(128), png(128, pixels=b"\0\xab\x29\x13")
        self.assertEqual(len(initial), len(swapped))
        self.assertNotEqual(initial, swapped)
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                task = self.request("operator", test_business.TASKS, dict(planId="S1-P1"))
                sent = self.action(task, "submit", photos=[upload(initial)])
                ref, = sent["photos"]
                returned = self.action(sent, "return")
                self.original(returned, ref, initial)
                other = self.request("operator", test_business.TASKS, dict(planId="S1-P1"))
                good = self.action(other, "submit", photos=[upload(swapped)])
                with closing(sqlite3.connect(self.demo if demo else self.business)) as db:
                    for sql, values in (("UPDATE evidence_photos SET content=? WHERE id=?", (swapped, ref["id"])),
                                        ("DELETE FROM evidence_photos WHERE id=?", (ref["id"],))):
                        with db:
                            db.execute(sql, values)
                        before = db.execute("PRAGMA data_version").fetchone()
                        self.original(returned, ref, status=409)
                        self.original(good, good["photos"][0], swapped)
                        self.action(returned, "submit", 409, photos=[photo(), dict(id=ref["id"])])
                        self.assertEqual(db.execute("PRAGMA data_version").fetchone(), before)
                self.assertEqual(self.action(good, "archive")["status"], "archived")
