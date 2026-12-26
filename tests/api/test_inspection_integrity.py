"""在独立 HTTP 服务和虚构库中验证巡检历史隔离、整批回滚及旧单兼容。"""
import json
import unittest
from contextlib import closing
from http.client import HTTPConnection

if __package__:
    from . import test_activity_link
    from .test_batch_inspection_link import expected_task, review, task_record
    from .test_inspection_photos import photo, sample
else:
    import test_activity_link
    from test_batch_inspection_link import expected_task, review, task_record
    from test_inspection_photos import photo, sample

import database


def actions(task):
    return f"tasks/{task['id']}/actions"


def submission(task, side):
    answers = [dict(itemId=item["id"], value=str(side) if item["inputType"] == "number" else item["example"])
               for item in task["inspectionItems"]]
    return dict(action="submit", version=task["version"], note=f"虚构记录 {side}",
                answers=answers, photos=[photo(side)])


def isolated(task):
    return dict(task_record(task), history=[], historyIncomplete=True)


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
        with database.session(*self.storage, write=True) as db:
            result = db.execute("UPDATE tasks SET data=? WHERE station=? AND id=?",
                                (json.dumps(task_record(task)), task["stationId"], task["id"]))
            self.assertEqual(result.rowcount, 1)

    def snapshot(self):
        # 列表隐藏了损坏的原始历史。另比对原始 JSON 和全部图片行，以发现补写历史或孤立图片。
        with database.session(*self.storage) as db:
            tasks = db.execute("SELECT station,id,data FROM tasks ORDER BY id").fetchall()
            photos = db.execute("""SELECT station,task,id,version,name,mime,content
                                   FROM evidence_photos ORDER BY id""").fetchall()
            return tasks, photos

    def verify_photo(self, task, side=None):
        ref, = task["photos"]
        path = f"/api/stations/S1/evidence/{task['id']}/{ref['id']}"
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request("GET", path, headers=self.headers["reviewer"])
            reply = client.getresponse()
            if side is None:
                self.assertEqual(reply.status, 409)
                self.assertEqual(reply.headers.get_content_type(), "application/json")
                self.assertNotIn("Content-Disposition", reply.headers)
                self.assertNotIn("Content-Digest", reply.headers)
                error = json.load(reply)
                self.assertEqual(set(error), {"error"})
                self.assertNotIn(ref["name"], error["error"])
                self.assertNotIn(ref["id"], error["error"])
                return
            self.assertEqual(reply.status, 200)
            self.assertEqual(reply.headers.get_content_type(), "image/png")
            self.assertEqual(reply.read(), sample(side))

    def verify(self, before, *expected):
        for role in ("operator", "reviewer", self.reader):
            self.assertCountEqual(self.send("tasks", role=role), expected)
        self.assertEqual(self.snapshot(), before)
        self.unchanged()

    def legacy_assignment(self):
        # 只去掉旧版未保存的摘要，仍用原有项目、版本和流转走实际提交接口。
        task = self.assign(planVersion=1)
        task.pop("inspectionSnapshot", None)
        self.store(task)
        return task

    def test_new_assignment_snapshot_blocks_partial_submission(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                self.storage = (self.demo, "demo") if demo else (self.business, "business")
                pending = self.assign(planVersion=1)
                self.assertRegex(pending.get("inspectionSnapshot", ""), r"^[a-f0-9]{64}$")
                self.assertEqual((pending["version"], pending["answers"]), (1, []))
                items = pending["inspectionItems"]
                self.assertGreater(len(items), 1)
                self.verify(self.snapshot(), pending)
                for changed in (items[:-1], items[::-1]):
                    damaged = dict(pending, inspectionItems=changed)
                    self.store(damaged)
                    before = self.snapshot()
                    # 按剩下的项目逐项填写，不能靠答案条数或类型不符来拒绝。
                    body = submission(damaged, 3)
                    self.send(actions(pending), body, 403, role=self.reader)
                    error = self.send(actions(pending), body, 409)["error"]
                    self.assertIn("巡检项目", error)
                    self.verify(before, dict(task_record(pending), inspectionItems=[], itemsIncomplete=True))
                    self.assertEqual(before[1], [])

    def test_partial_legacy_items_reject_single_and_mixed_review(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                self.storage = (self.demo, "demo") if demo else (self.business, "business")
                good = self.submit(self.assign(planVersion=1), 2)
                old = self.submit(self.legacy_assignment(), 3)
                self.assertNotIn("inspectionSnapshot", old)
                self.assertEqual((old["version"], len(old["answers"])), (2, 3))
                self.assertEqual(old["history"][-1]["answers"], old["answers"])
                # 仅删除末项，顶层和历史仍保留三条答案及原图。
                self.store(dict(old, inspectionItems=old["inspectionItems"][:-1]))
                blocked = dict(task_record(old), inspectionItems=[], itemsIncomplete=True)
                before = self.snapshot()
                self.verify(before, good, blocked)
                stale = dict(action="archive", version=1)
                self.assertIn("已变更", self.send(actions(old), stale, 409, role="reviewer")["error"])
                for action, rows, line in (("archive", [good, old], 2), ("return", [old, good], 1)):
                    body = review(action, rows)
                    single = dict(action=action, version=old["version"], note=body["note"])
                    error = self.send(actions(old), single, 409, role="reviewer")["error"]
                    self.assertIn("巡检项目", error)
                    self.verify(before, good, blocked)
                    error = self.send("tasks/review", body, 409, role="reviewer")["error"]
                    self.assertIn(f"第 {line} 行", error)
                    self.assertIn(old["id"], error)
                    self.assertIn("巡检项目", error)
                    self.verify(before, good, blocked)
                    self.verify_photo(good, 2)
                    self.verify_photo(old, 3)

    def test_legacy_resubmission_checks_each_submission_and_latest_answers(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                self.storage = (self.demo, "demo") if demo else (self.business, "business")
                first = self.submit(self.legacy_assignment(), 2)
                # 旧单答案按项目编号核对，顶层展示顺序可以不同。
                self.store(dict(first, answers=first["answers"][::-1]))
                returned = self.send(actions(first), dict(action="return", version=2, note="虚构补录"),
                                     role="reviewer")
                self.changed("task", ("退回巡检结果", first["id"], 3, "reviewer"))
                self.assertEqual((returned["status"], returned["version"]), ("returned", 3))
                again = self.submit(returned, 4)
                self.assertNotIn("inspectionSnapshot", again)
                self.assertEqual((again["status"], again["version"]), ("submitted", 4))
                self.assertEqual(again["history"][:2], first["history"])
                self.assertEqual(again["history"][:-1], returned["history"])
                self.assertNotEqual(again["answers"], first["answers"])
                self.assertEqual(again["answers"], again["history"][-1]["answers"])
                self.assertEqual(again["photos"], again["history"][-1]["photos"])
                ids = [item["id"] for item in again["inspectionItems"]]
                for event in (first, again):
                    self.assertEqual([a["itemId"] for a in event["answers"]], ids)
                self.verify(self.snapshot(), again)

                # 总数不变，分别只改首次提交的编号、顶层编号或顶层值。
                def wrong_id(answers):
                    return [dict(answers[0], itemId="other-item"), *answers[1:]]

                history = list(again["history"])
                history[1] = dict(history[1], answers=wrong_id(first["answers"]))
                for damaged in (dict(again, history=history), dict(again, answers=wrong_id(again["answers"])),
                                dict(again, answers=first["answers"])):
                    self.store(damaged)
                    before = self.snapshot()
                    error = self.send("tasks/review", review("archive", [again]), 409, role="reviewer")["error"]
                    self.assertIn("巡检项目", error)
                    self.verify(before, dict(task_record(damaged), inspectionItems=[], itemsIncomplete=True))
                    self.verify_photo(first, 2)
                    self.verify_photo(again, 4)

    def test_mixed_review_rejects_in_either_order(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                self.storage = (self.demo, "demo") if demo else (self.business, "business")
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
                        self.verify_photo(bad)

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

    def test_damaged_old_photo_blocks_review_and_rolls_back_an_earlier_row(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                self.storage = (self.demo, "demo") if demo else (self.business, "business")
                good = self.submit(self.assign(planVersion=1), 2)
                first = self.submit(self.assign(planVersion=1), 3)
                returned = self.send(actions(first), dict(action="return", version=2, note="虚构补录"),
                                     role="reviewer")
                self.changed("task", ("退回巡检结果", first["id"], 3, "reviewer"))
                current = self.submit(returned, 4)
                # 新轮照片存在且可解码，旧轮原件独立损坏。
                with database.session(*self.storage, write=True) as db:
                    count = db.execute("UPDATE evidence_photos SET content=? WHERE id=?",
                                       (bytes(first["photos"][0]["size"]), first["photos"][0]["id"])).rowcount
                    self.assertEqual(count, 1)
                before = self.snapshot()
                for action in ("archive", "return"):
                    single = dict(action=action, version=current["version"], note="虚构审核")
                    error = self.send(actions(current), single, 409, role="reviewer")["error"]
                    self.assertIn("照片", error)
                    mixed = review(action, [good, current])
                    failed = self.send("tasks/review", mixed, 409, role="reviewer")["error"]
                    self.assertIn("第 2 行", failed)
                    self.assertIn("照片", failed)
                    self.verify(before, good, task_record(current))
                self.verify_photo(first)
                self.verify_photo(current)
                self.verify_photo(good, 2)
                done = self.send(actions(good), dict(action="archive", version=good["version"]), role="reviewer")
                self.assertEqual(done["status"], "archived")
                self.changed("task", ("巡检归档", good["id"], 3, "reviewer"))

    def test_incomplete_assignment_and_return_cannot_save_answers_or_photos(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                self.storage = (self.demo, "demo") if demo else (self.business, "business")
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
                        self.verify_photo(returned)

    def test_legacy_tasks_survive_restart_alongside_incomplete_history(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                self.storage = (self.demo, "demo") if demo else (self.business, "business")
                with self.station(demo):
                    text = self.assign()
                    old = self.assign(planVersion=1, plannedDate="2028-02-29")
                    old.pop("inspectionSnapshot", None)
                    for key in ("workPlan", "cycle"):
                        del old[key]
                    self.store(old)
                    old = expected_task(old)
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
                    self.assertNotIn("inspectionSnapshot", archived[1])
                    self.assertEqual(archived[1]["answers"], filled["answers"])
                    self.assertEqual(archived[1]["photos"], filled["photos"])
                    self.assertCountEqual(self.send("tasks", role="reviewer"), [*archived, isolated(bad)])
