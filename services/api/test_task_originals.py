"""用独立回环服务和虚构数据核对派单项目原件、旧库升级与回滚。"""
import json
import sqlite3
import unittest
from contextlib import closing

import domain
from identity import test_business
from modules.evidence.test_evidence import png, upload
from test_task_batch import review, sample

TASKS = test_business.TASKS
FORM = dict(planId="S1-P1", planVersion=1)


def store(db, task):
    # 仅在本测试的临时库模拟历史格式或资料受损。
    with db:
        db.execute("UPDATE tasks SET data=? WHERE station=? AND id=?",
                   (json.dumps({k: v for k, v in task.items() if k != "taskRevision"}), "S1", task["id"]))


def state(db):
    tables = ("tasks", "evidence_photos", "task_imports", "activity_records", "task_item_snapshots")
    rows = {table: db.execute(f"SELECT * FROM {table} ORDER BY rowid").fetchall() for table in tables}
    rows["data_version"] = db.execute("PRAGMA data_version").fetchone()
    return rows


class TaskOriginalsTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def submit(self, task, status=200):
        body = dict(action="submit", version=task["version"], note="虚构填报")
        if task.get("inspectionItems"):
            body.update(answers=test_business.answers(task["inspectionItems"], task["version"] > 1),
                        photos=[upload(png())])
        return self.request("operator", f"{TASKS}/{task['id']}/actions", body, status)

    def confirm(self):
        text = sample(2)
        preview = self.request("operator", TASKS + "/import", dict(csv=text, preview=True))
        return dict(csv=text, preview=False, previewId=preview["previewId"], requestId="虚构批派")

    def check_list(self, *expected):
        rows = []
        for item in expected:
            row = dict(item)
            row.pop("taskRevision", None)
            if not row.get("itemsIncomplete") and row["status"] != "archived":
                row["taskRevision"] = domain._snapshot_digest({k: v for k, v in row.items() if k != "itemsUnverified"})
            rows.append(row)
        for role in ("operator", "reviewer"):
            self.assertCountEqual(self.request(role, TASKS), rows)

    def test_independent_original_survives_missing_or_replaced_inline_digest(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo), closing(
                    sqlite3.connect(self.demo if demo else self.business)) as db:
                self.check_list()
                first = self.request("operator", TASKS, FORM)
                second = self.request("operator", TASKS, FORM)
                body = self.confirm()
                receipt = self.request("operator", TASKS + "/import", body)
                neighbor, other = receipt["tasks"]
                self.assertEqual(dict(db.execute("SELECT task,digest FROM task_item_snapshots WHERE station='S1'")),
                                 {t["id"]: t["inspectionSnapshot"] for t in (first, second, neighbor, other)})
                first.pop("inspectionSnapshot")
                store(db, first)
                self.check_list(first, second, neighbor, other)
                # 仍有完整原件，不能因单内摘要和项目同时消失便降为文字单。
                partial = dict(first, inspectionItems=first["inspectionItems"][:-1])
                stripped = {key: value for key, value in first.items() if key not in ("planVersion", "inspectionItems")}
                for damaged in (partial, stripped):
                    store(db, damaged)
                    before = state(db)
                    self.check_list(dict(damaged, inspectionItems=[], itemsIncomplete=True), second, neighbor, other)
                    self.assertIn("巡检项目", self.submit(damaged, 409)["error"])
                    self.assertEqual(state(db), before)

                # 新摘要与替换的项目、答案和历次提交自洽，只有独立派单依据能识别替换。
                bad = self.submit(second)
                bad["inspectionItems"][0]["name"] = "虚构替换项目"
                bad["inspectionSnapshot"] = domain._inspection_snapshot(bad)
                self.assertTrue(domain.valid_task_items(bad))
                store(db, bad)
                good = self.submit(neighbor)
                # 批派单自身和首次回执相符，另存摘要与之冲突时不可任选其一。
                with db:
                    db.execute("UPDATE task_item_snapshots SET digest=? WHERE task=?",
                               (bad["inspectionSnapshot"], other["id"]))
                before = state(db)
                self.assertEqual([row[-1] for row in before["evidence_photos"]], [png(), png()])
                self.check_list(good, *(dict(t, inspectionItems=[], itemsIncomplete=True)
                                        for t in (stripped, bad, other)))
                self.submit(other, 409)
                self.request("operator", TASKS + "/review", review([bad]), 403)
                self.request("operator", "/stations/S2/tasks", status=403)
                self.assertEqual(self.request("manager", "/stations/S2/tasks"), [])
                if not demo:
                    self.request(None, TASKS, status=401)
                    self.request("manager", TASKS, status=403)
                for action in ("return", "archive"):
                    path = f"{TASKS}/{bad['id']}/actions"
                    vote = dict(action=action, note="虚构核对", version=2)
                    self.assertIn("巡检项目", self.request("reviewer", path, vote, 409)["error"])
                    for line, pair in enumerate(([bad, good], [good, bad]), 1):
                        error = self.request("reviewer", TASKS + "/review", review(pair, action, "复核"), 409)["error"]
                        self.assertIn(f"第 {line} 行", error)
                        self.assertIn(bad["id"], error)
                        self.assertIn("巡检项目", error)
                self.assertEqual(self.request("operator", TASKS + "/import", body), receipt)
                self.assertEqual(state(db), before)
                done, = self.request("reviewer", TASKS + "/review", review([good]))["tasks"]
                self.assertEqual((done["status"], done["version"]), ("archived", 3))
                self.assertEqual(done["photos"], good["photos"])

    def test_legacy_evidence_distinctions_after_upgrade_and_restart(self):
        for demo in (True, False):
            with self.subTest(demo=demo), closing(sqlite3.connect(self.demo if demo else self.business)) as db:
                with self.service(demo=demo):
                    text = self.request("operator", TASKS, dict(planId="S1-P1"))
                    inline = self.request("operator", TASKS, FORM)
                    full = self.request("operator", TASKS, FORM)
                    short = self.request("operator", TASKS, FORM)
                    broken = self.submit(self.request("operator", TASKS, FORM))

                # 早期直派只有项目本身。V1 少项无从确认，V2 可由提交时留下的答案发现矛盾。
                with db:
                    db.execute("DROP TABLE task_item_snapshots")
                for old in (full, short, broken):
                    del old["inspectionSnapshot"]
                    if old is not full:
                        old["inspectionItems"].pop()
                    store(db, old)
                originals = db.execute("SELECT * FROM tasks ORDER BY rowid").fetchall()
                unknown = dict(full, itemsUnverified=True)
                blocked = dict(broken, inspectionItems=[], itemsIncomplete=True)
                with self.service(demo=demo):
                    self.assertEqual(db.execute("SELECT * FROM task_item_snapshots").fetchall(), [])
                    self.assertEqual(db.execute("SELECT * FROM tasks ORDER BY rowid").fetchall(), originals)
                    # 另一站同号、本站相同前缀都不构成原件。
                    with db:
                        db.executemany("INSERT INTO task_item_snapshots VALUES(?,?,?)",
                                       [("S2", short["id"], "0" * 64), ("S1", short["id"] + "a", "0" * 64)])
                    before = state(db)
                    self.check_list(text, inline, unknown, dict(short, itemsUnverified=True), blocked)
                    self.request("reviewer", TASKS + "/review", review([broken]), 409)
                    self.submit(dict(short, version=2), 409)
                    self.request("reviewer", TASKS + "/review", review([]), 400)
                    self.assertEqual(state(db), before)
                    plain = self.submit(text)
                    sent = self.submit(short)
                    self.assertTrue(sent["itemsUnverified"])
                    self.assertEqual(sent["taskRevision"], domain._snapshot_digest(json.loads(
                        db.execute("SELECT data FROM tasks WHERE id=?", (sent["id"],)).fetchone()[0])))
                    returned = self.request("reviewer", f"{TASKS}/{sent['id']}/actions",
                                            dict(version=2, action="return", note="虚构复核",
                                                 taskRevision=sent["taskRevision"]))
                    self.assertTrue(returned["itemsUnverified"])
                    again = self.submit(returned)
                    self.assertTrue(again["itemsUnverified"])
                    done, plain_done = self.request("reviewer", TASKS + "/review", review([again, plain]))["tasks"]
                    self.assertTrue(done["itemsUnverified"])
                    self.assertEqual((done["status"], done["version"]), ("archived", 5))
                    self.assertEqual(done["history"][:-1], again["history"])
                    self.assertNotIn("itemsUnverified", plain_done)
                    self.assertNotIn("inspectionItems", plain_done)
                    raw = db.execute("SELECT data FROM tasks WHERE id=?", (short["id"],)).fetchone()[0]
                    self.assertEqual(dict(json.loads(raw), itemsUnverified=True), done)
                    self.assertNotIn("itemsUnverified", raw)
                    self.assertNotIn("inspectionSnapshot", raw)
                    self.assertEqual(state(db)["task_item_snapshots"], before["task_item_snapshots"])
                with self.service(demo=demo):
                    self.check_list(plain_done, inline, unknown, done, blocked)
                    self.assertEqual(state(db)["task_item_snapshots"], before["task_item_snapshots"])

    def test_failed_snapshot_insert_cancels_direct_and_whole_import(self):
        with self.service(demo=True), closing(sqlite3.connect(self.demo)) as db:
            body = self.confirm()
            for condition, path, payload in (("1", TASKS, FORM),
                                             ("(SELECT count(*) FROM tasks)=2", TASKS + "/import", body)):
                with db:
                    db.execute(f"""CREATE TRIGGER refuse_snapshot BEFORE INSERT ON task_item_snapshots
                                   WHEN {condition} BEGIN SELECT RAISE(ABORT, '虚构写入失败'); END""")
                before = state(db)
                self.request("operator", path, payload, 503)
                self.assertEqual(state(db), before)
                with db:
                    db.execute("DROP TRIGGER refuse_snapshot")
            created = self.request("operator", TASKS + "/import", body)
            self.assertEqual(len(created["tasks"]), 2)
            self.assertEqual(len(state(db)["task_item_snapshots"]), 2)
