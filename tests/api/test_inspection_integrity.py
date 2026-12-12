"""在独立 HTTP 服务和虚构库中验证巡检历史隔离、整批回滚及旧单兼容。"""
import json
import sqlite3
import unittest
from contextlib import closing
from http.client import HTTPConnection

if __package__:
    from . import test_activity_link
    from .test_batch_inspection_link import review
    from .test_inspection_photos import photo, sample
else:
    import test_activity_link
    from test_batch_inspection_link import review
    from test_inspection_photos import photo, sample


def actions(task):
    return f"tasks/{task['id']}/actions"


def submission(task, side):
    answers = [dict(itemId=item["id"], value=str(side) if item["inputType"] == "number" else item["example"])
               for item in task["inspectionItems"]]
    return dict(action="submit", version=task["version"], note=f"虚构记录 {side}",
                answers=answers, photos=[photo(side)])


def isolated(task):
    return dict(task, history=[], historyIncomplete=True)


class InspectionIntegrityTest(unittest.TestCase):
    fixture = test_activity_link.ActivityLinkTest
    setUp = fixture.setUp
    service = fixture.service
    station = fixture.station
    request = fixture.request
    send = fixture.send
    page = fixture.page
    changed = fixture.changed
    unchanged = fixture.unchanged

    def assign(self, **fields):
        task = self.send("tasks", dict(planId="S1-P1", **fields))
        self.changed("task", ("巡检派单", task["id"], 1, "operator"))
        return task

    def submit(self, task, side):
        body = submission(task, side)
        saved = self.send(actions(task), body)
        self.changed("task", ("提交巡检结果", task["id"], task["version"] + 1, "operator"))
        self.assertEqual(saved["answers"], body["answers"])
        self.assertEqual(saved["photos"][0]["size"], len(sample(side)))
        return saved

    def store(self, task):
        # 仅在临时库替换待验证的虚构历史或旧版快照，业务操作全部走 HTTP。
        with closing(sqlite3.connect(self.storage)) as db, db:
            result = db.execute("UPDATE tasks SET data=? WHERE station=? AND id=?",
                                (json.dumps(task), task["stationId"], task["id"]))
            self.assertEqual(result.rowcount, 1)

    def snapshot(self):
        # 列表隐藏了损坏的原始历史。另比对原始 JSON 和全部图片行，以发现补写历史或孤立图片。
        with closing(sqlite3.connect(self.storage)) as db:
            tasks = db.execute("SELECT station,id,data FROM tasks ORDER BY id").fetchall()
            photos = db.execute("""SELECT station,task,id,version,name,mime,content
                                   FROM evidence_photos ORDER BY id""").fetchall()
            return tasks, photos

    def verify_photo(self, task, side):
        ref, = task["photos"]
        path = f"/api/stations/S1/evidence/{task['id']}/{ref['id']}"
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request("GET", path, headers=self.headers["reviewer"])
            reply = client.getresponse()
            self.assertEqual(reply.status, 200)
            self.assertEqual(reply.headers.get_content_type(), "image/png")
            self.assertEqual(reply.read(), sample(side))

    def verify(self, before, *expected):
        for role in ("operator", "reviewer", self.reader):
            self.assertCountEqual(self.send("tasks", role=role), expected)
        self.assertEqual(self.snapshot(), before)
        self.unchanged()

    def test_mixed_review_rejects_in_either_order(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                self.storage = self.demo if demo else self.business
                period = dict(planVersion=1, plannedDate="2027-12-31", plannedEndDate="2028-01-02")
                good = self.submit(self.assign(**period), 2)
                bad = self.submit(self.assign(**period), 3)
                self.assertNotEqual(good["answers"], bad["answers"])
                for action, rows, line, history in (
                    ("archive", [good, bad], 2, None),
                    ("return", [bad, good], 1, []),
                ):
                    with self.subTest(action=action, abnormal_line=line):
                        self.store(dict(bad, history=history))
                        before = self.snapshot()
                        self.verify(before, good, isolated(bad))
                        self.assertEqual(self.request("manager", "/stations/S2/tasks"), [])
                        self.request("operator", "/stations/S2/tasks", status=403)
                        body = review(action, rows)
                        self.send("tasks/review", body, 403)
                        self.request("reviewer", "/stations/S2/tasks/review", body, 403)
                        single = dict(action=action, version=bad["version"], note=body["note"])
                        error = self.send(actions(bad), single, 409, role="reviewer")["error"]
                        self.assertIn("流转", error)
                        self.verify(before, good, isolated(bad))
                        error = self.send("tasks/review", body, 409, role="reviewer")["error"]
                        self.assertIn(f"第 {line} 行", error)
                        self.assertIn(bad["id"], error)
                        self.assertIn("流转", error)
                        self.verify(before, good, isolated(bad))
                        self.verify_photo(good, 2)
                        self.verify_photo(bad, 3)

                # 上批正常行未消耗版本，原版本仍可单独归档。旧请求不得重复生效。
                body = review("archive", [good])
                done, = self.send("tasks/review", body, role="reviewer")["tasks"]
                self.assertEqual((done["id"], done["status"], done["version"]), (good["id"], "archived", 3))
                self.assertEqual(done["history"][:-1], good["history"])
                self.assertEqual(done["photos"], good["photos"])
                self.assertEqual(done["answers"], good["answers"])
                self.changed("task", ("巡检归档", good["id"], 3, "reviewer"))
                after = self.snapshot()
                self.assertEqual(after[1], before[1])
                self.send("tasks/review", body, 409, role="reviewer")
                self.verify(after, done, isolated(bad))

    def test_incomplete_assignment_and_return_cannot_save_answers_or_photos(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                self.storage = self.demo if demo else self.business
                pending = self.assign(planVersion=1)
                sent = self.submit(self.assign(planVersion=1), 2)
                returned = self.send(actions(sent), dict(action="return", version=2, note="虚构补录"),
                                     role="reviewer")
                self.changed("task", ("退回巡检结果", sent["id"], 3, "reviewer"))
                missing = dict(pending)
                del missing["history"]
                for damaged in (missing, dict(pending, history=[])):
                    with self.subTest(history=damaged.get("history", "缺失")):
                        self.store(damaged)
                        before = self.snapshot()
                        self.assertEqual(len(before[1]), 1)
                        error = self.send(actions(pending), submission(pending, 4), 409)["error"]
                        self.assertIn("流转", error)
                        self.verify(before, isolated(pending), returned)

                first, submitted, last = returned["history"]
                revised = submission(returned, 5)
                self.assertNotEqual(revised["answers"], returned["answers"])
                for history in ([], [first, submitted], [first, last, submitted],
                                [first, submitted, dict(last, action="archive")]):
                    with self.subTest(actions=[step["action"] for step in history]):
                        self.store(dict(returned, history=history))
                        before = self.snapshot()
                        error = self.send(actions(returned), revised, 409)["error"]
                        self.assertIn("流转", error)
                        self.verify(before, isolated(pending), isolated(returned))
                        self.verify_photo(returned, 2)

    def test_legacy_tasks_survive_restart_alongside_incomplete_history(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                self.storage = self.demo if demo else self.business
                with self.station(demo):
                    text = self.assign()
                    old = self.assign(planVersion=1, plannedDate="2028-02-29")
                    for key in ("workPlan", "cycle"):
                        del old[key]
                    self.store(old)
                    bad = self.assign()
                    self.store(dict(bad, history=None))
                    self.verify(self.snapshot(), text, old, isolated(bad))

                with self.service(demo=demo):
                    self.assertCountEqual(self.send("tasks"), [text, old, isolated(bad)])
                    plain = self.send(actions(text), dict(version=1, action="submit", note="虚构文字单"))
                    filled = self.send(actions(old), submission(old, 3))
                    body = review("archive", [plain, filled])
                    archived = self.send("tasks/review", body, role="reviewer")["tasks"]
                    self.assertEqual([t["id"] for t in archived], [text["id"], old["id"]])
                    for task in archived:
                        self.assertEqual((task["status"], task["version"]), ("archived", 3))
                        self.assertEqual([e["action"] for e in task["history"]],
                                         ["assign", "submit", "archive"])
                        self.assertFalse({"historyIncomplete", "plannedEndDate", "workPlan", "cycle"} & task.keys())
                    self.assertFalse({"plannedDate", "planVersion", "answers", "photos"} & archived[0].keys())
                    self.assertEqual(archived[1]["plannedDate"], old["plannedDate"])
                    self.assertEqual(archived[1]["answers"], filled["answers"])
                    self.assertEqual(archived[1]["photos"], filled["photos"])
                    self.assertCountEqual(self.send("tasks", role="reviewer"), [*archived, isolated(bad)])
