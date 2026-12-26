"""用回环 HTTP 和独立虚构库复核普通巡检的同号同版分歧。"""
import json
import unittest
from hashlib import sha256

import database
import testkit
import domain
import server
from identity import test_business
from modules import evidence
from modules.evidence.test_evidence import png, upload
from test_task_batch import sample
from test_task_originals import TASKS, store


def actions(task):
    return f"{TASKS}/{task['id']}/actions"


def observed(task):
    return {key: task[key] for key in ("id", "version", "taskRevision")}


def submit(task, **fields):
    return dict(action="submit", note="虚构填报", version=task["version"], taskRevision=task["taskRevision"],
                answers=test_business.answers(task["inspectionItems"], False), **fields)


class TaskRevisionTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def test_list_batches_photo_lookup_and_rejects_unreferenced_original(self):
        with database.session(testkit.fresh(self), "demo", prepare=True) as db:
            domain.initialize(db)
            evidence.initialize(db)
            ids = [domain.change_task(db, "S1", None, "operator", dict(planId="S1-P1"))["id"]
                   for _ in range(32)]
            db.execute("INSERT INTO evidence_photos VALUES(?,?,?,?,?,?,?)",
                       ("S1", ids[0], "extra", 1, "虚构.png", "image/png", png()))
            with testkit.trace(db) as queries:
                tasks = server._task_list(db, "S1")
            self.assertEqual([t["id"] for t in tasks], ids[::-1])
            self.assertEqual([t["id"] for t in tasks if "taskRevision" not in t], ids[:1])
            self.assertLessEqual(sum("evidence_photos" in q for q in queries), 2)

    def raw(self, db, task):
        raw = json.loads(db.execute("SELECT data FROM tasks WHERE station=? AND id=?",
                                    ("S1", task["id"])).fetchone()[0])
        self.assertNotIn("taskRevision", raw)
        self.assertEqual(task, dict(raw, taskRevision=task["taskRevision"]))
        data = json.dumps(raw, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
        self.assertEqual(task["taskRevision"], sha256(data).hexdigest())
        return raw

    def test_same_version_different_return_or_historical_photo(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo), testkit.observe(
                    self.demo if demo else self.business, "demo" if demo else "business") as db:
                task = self.request("operator", TASKS, dict(planId="S1-P2", planVersion=1))
                path = actions(task)
                self.raw(db, task)
                self.assertEqual(self.request("operator", TASKS), [task])
                first = self.request("operator", path, submit(task, photos=[upload(png(128))]))
                self.raw(db, first)
                returned = self.request("reviewer", path, dict(action="return", note="虚构补正甲",
                                        version=2, taskRevision=first["taskRevision"]))
                # 仅退回意见不同。时间、站点、编号、版本、原图与冻结项目不变。
                copy = self.raw(db, returned)
                copy["history"][-1]["note"] = "虚构补正乙"
                store(db, copy)
                latest, = self.request("operator", TASKS)
                self.raw(db, latest)
                self.assertNotEqual(latest["taskRevision"], returned["taskRevision"])
                before = testkit.contents(db)
                self.request("operator", path, submit(returned, photos=[upload(png())]), 409)
                self.assertEqual(testkit.contents(db), before)
                revised = self.request("operator", path, submit(latest))
                self.assertEqual(revised["photos"], [])
                again = self.request("reviewer", path, dict(action="return", note="虚构复核",
                                     version=4, taskRevision=revised["taskRevision"]))
                # 只改早期原件和对应摘要，图名、大小和最新提交的内容均相同。
                copy = self.raw(db, again)
                raw = png(128, b"\0abc")
                ref, = copy["history"][1]["photos"]
                ref["sha256"] = sha256(raw).hexdigest()
                with testkit.transaction(db):
                    db.execute("UPDATE evidence_photos SET content=? WHERE id=?", (raw, ref["id"]))
                    store(db, copy)
                latest, = self.request("operator", TASKS)
                self.raw(db, latest)
                self.assertNotEqual(latest["taskRevision"], again["taskRevision"])
                before = testkit.contents(db)
                self.request("operator", path, submit(again, photos=[upload(png())]), 409)
                self.assertEqual(testkit.contents(db), before)
                saved = self.request("operator", path, submit(latest, photos=[upload(png())]))
                self.raw(db, saved)
                self.assertEqual(saved["version"], 6)
                with testkit.transaction(db):
                    db.execute("DELETE FROM evidence_photos WHERE id=?", (ref["id"],))
                damaged, = self.request("reviewer", TASKS)
                self.assertNotIn("taskRevision", damaged)
                self.request("reviewer", path, dict(action="archive", version=6), 409)

    def test_import_retry_and_mixed_review_are_atomic(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo), testkit.observe(
                    self.demo if demo else self.business, "demo" if demo else "business") as db:
                path = TASKS + "/import"
                csv = sample(2)
                preview = self.request("operator", path, dict(preview=True, csv=csv))
                self.assertNotIn("tasks", preview)
                confirm = dict(preview=False, csv=csv, previewId=preview["previewId"], requestId="虚构重取")
                receipt = self.request("operator", path, confirm)
                self.assertNotIn("taskRevision", db.execute("SELECT result FROM task_imports").fetchone()[0])
                submitted = []
                for assigned in receipt["tasks"]:
                    self.raw(db, assigned)
                    submitted.append(self.request("operator", actions(assigned), submit(assigned)))
                good, old = submitted
                copy = self.raw(db, old)
                copy["result"] = copy["history"][-1]["note"] = "另一份虚构填报"
                store(db, copy)
                before = testkit.contents(db)
                self.assertEqual(self.request("operator", path, confirm), receipt)
                path = TASKS + "/review"
                for action in ("archive", "return"):
                    body = dict(action=action, note="虚构审核", items=list(map(observed, submitted)))
                    self.request("operator", path, body, 403)
                    self.request("reviewer", path.replace("S1", "S2"), body, 403)
                    for revision, code in ((old["taskRevision"], 409), (None, 400), ("A" * 64, 400)):
                        body["items"][1]["taskRevision"] = revision
                        message = self.request("reviewer", path, body, code)["error"]
                        self.assertIn("第 2 行", message)
                        self.assertIn(old["id"], message)
                        self.assertEqual(testkit.contents(db), before)
                latest, = [t for t in self.request("reviewer", TASKS) if t["id"] == old["id"]]
                body = dict(action="return", note="虚构重核", items=[observed(good), observed(latest)])
                resubmitted = []
                for task in self.request("reviewer", path, body)["tasks"]:
                    self.raw(db, task)
                    self.assertEqual(task["status"], "returned")
                    resubmitted.append(self.request("operator", actions(task), submit(task)))
                batch = dict(action="archive", items=list(map(observed, resubmitted)))
                archived = self.request("reviewer", path, batch)["tasks"]
                self.assertEqual(len(archived), 2)
                self.assertTrue(all(t["status"] == "archived" and "taskRevision" not in t for t in archived))

                # 重取不能把已残缺的首次回执当成完整的派单依据。
                original = json.loads(db.execute("SELECT result FROM task_imports").fetchone()[0])
                original["tasks"][1]["history"] = []
                with testkit.transaction(db):
                    db.execute("UPDATE task_imports SET result=?", (json.dumps(original),))
                before = testkit.contents(db)
                intact, damaged = self.request("operator", TASKS + "/import", confirm)["tasks"]
                self.assertEqual(intact, receipt["tasks"][0])
                self.assertEqual(damaged, original["tasks"][1])
                self.assertNotIn("taskRevision", damaged)
                self.assertEqual(testkit.contents(db), before)

    def test_invalid_revision_and_legacy_text_actions(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo), testkit.observe(
                    self.demo if demo else self.business, "demo" if demo else "business") as db:
                task = self.request("operator", TASKS, dict(planId="S1-P1"))
                path = actions(task)
                body = dict(action="submit", version=1, note="虚构文字")
                before = testkit.contents(db)
                for invalid in (None, False, 1, {}, [], "", "A"*64, "a"*63, "0"*64+"\n"):
                    self.request("operator", path, dict(body, taskRevision=invalid), 400)
                self.request("operator", path, dict(body, taskRevision="0"*64), 409)
                self.request("reviewer", path, dict(body, taskRevision=None), 403)
                self.assertEqual(testkit.contents(db), before)
                submitted = self.request("operator", path, body)
                raw = self.raw(db, submitted)
                store(db, dict(raw, history=[]))
                damaged, = self.request("reviewer", TASKS)
                self.assertTrue(damaged["historyIncomplete"])
                self.assertNotIn("taskRevision", damaged)
                store(db, raw)
                self.request("operator", path, dict(body, taskRevision=task["taskRevision"]), 409)
                done = self.request("reviewer", path, dict(action="archive", version=2,
                                    taskRevision=submitted["taskRevision"]))
                self.assertNotIn("taskRevision", done)
                self.assertEqual(self.request("reviewer", TASKS), [done])
