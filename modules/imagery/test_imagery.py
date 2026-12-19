"""仅使用独立业务库、虚构任务及程序生成的四种色块。"""
import sqlite3
import unittest
from unittest.mock import patch

from domain import Problem
from modules import aerial, defects, imagery
from modules.evidence.test_evidence import png, upload


def batch(task, index=1, size=None, sid="S1"):
    def photo(value):
        return upload(png(size, bytes((0, 10, index, value))))
    fields = dict(deviceId=sid + "-D1", taskId=task, requestId=f"sample-{index}",
                  visible=photo(1), thermal=photo(2))
    if index == 2:
        fields.update(version=2)
    return fields


def step(version, action, finding="abnormal", **fields):
    body = dict(version=version, action=action, requestId=f"step-{version}", note="虚构标注")
    if action in ("interpret", "compare"):
        body.update(x=120, y=760, finding=finding)
    if action == "compare" and finding == "abnormal":
        body.update(categoryId="INV-TEMP", categoryVersion=1)
    return dict(body, **fields)


def register(send, code="1"):
    nest = send("aerial/nests", dict(code="N-" + code, name="虚构机巢"))
    drone = send("aerial/drones", dict(code="D-" + code, name="虚构无人机", nestId=nest["id"]))
    task = send("aerial/tasks", dict(code="T-" + code, name="虚构任务", nestId=nest["id"], droneId=drone["id"]))
    path = "aerial/tasks/" + task["id"] + "/receipts"
    for i, status in enumerate(("inProgress", "completed"), 1):
        send(path, dict(version=i, sequence=i, status=status, progress=i*50,
                        messageId=code+"-progress-"+str(i), note="模拟回执"))
    return task["id"]


def submit(send, finding="abnormal", size=None):
    task = register(send)
    first = send("imagery", batch(task, size=size))
    path = "imagery/" + first["id"]
    send(path + "/actions", step(1, "interpret"))
    send(path + "/recapture", batch(task, 2, size))
    send(path + "/actions", step(3, "compare", finding))
    return path


class ImageryTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.addCleanup(self.db.close)
        for module in (aerial, defects, imagery):
            module.initialize(self.db)
        self.db.commit()
        self.original = self.send("defects")

    def send(self, path, body=None, role="operator", actor=None, sid="S1"):
        resource, *tail = path.split("/")
        module = dict(imagery=imagery, aerial=aerial, defects=defects)[resource]
        extra = {} if module is defects else dict(actor_id=actor)
        return module.handle(self.db, "GET" if body is None else "POST", sid, tail, {}, role, body, **extra)

    def reject(self, code, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.send(*args, **kwargs)
        self.assertEqual(caught.exception.status, code, str(caught.exception))

    def test_same_second_order_follows_last_step_not_creation_or_replay(self):
        first, second = register(self.send), register(self.send, "2")
        with patch.object(imagery, "now", return_value="2026-11-20T08:55:00+08:00"):
            a = self.send("imagery", batch(first))
            original = dict(batch(second, 3), requestId="other-case")
            b = self.send("imagery", original)
            self.assertEqual([i["id"] for i in self.send("imagery")["items"]], [b["id"], a["id"]])
            path = "imagery/" + a["id"]
            self.send(path + "/actions", step(1, "interpret"))
            self.send(path + "/recapture", batch(second, 2))
            self.assertEqual(self.send("imagery", original), b)
            self.assertEqual([i["id"] for i in self.send("imagery")["items"]], [a["id"], b["id"]])

    def test_two_rounds_return_approve_replay_and_follow_defect(self):
        path = submit(self.send)
        self.assertEqual(self.original, self.send("defects"))
        actions = path + "/actions"
        self.reject(403, actions, step(4, "approve"))
        self.send(actions, step(4, "return"), "reviewer")
        self.send(actions, step(5, "compare", x=0, y=1000))
        approval = step(6, "approve")
        final = self.send(actions, approval, "reviewer")
        self.assertEqual(final["allowedActions"], [])
        self.assertEqual(self.send(actions, approval, "reviewer"), final)
        self.reject(409, actions, step(7, "approve"), "reviewer")
        self.assertEqual(self.send("imagery", batch(final["taskId"])), final)
        self.assertEqual(len(self.send("defects")), len(self.original)+1)
        defect = "defects/" + final["defectId"]
        linked = self.send(defect)
        self.assertEqual(linked["deviceId"], final["deviceId"])
        self.assertEqual(linked["imageryId"], final["id"])
        self.assertEqual(linked["history"][0]["role"], "reviewer")
        self.reject(403, "defects", dict(deviceId="S1-D1", categoryId="INV-TEMP", description="虚构"), "reviewer")
        self.send(defect + "/actions", dict(action="submit", note="虚构处理", version=1))
        archived = self.send(defect + "/actions", dict(action="archive", note="虚构归档", version=2), "reviewer")
        self.assertEqual(archived["imageryId"], final["id"])
        imagery.check_restore(self.db)
        self.assertEqual(self.send("imagery")["items"], [final])
        self.assertEqual(self.send("defects/stats")["total"], len(self.original) + 1)

    def test_clear_or_return_does_not_create_defects(self):
        path = submit(self.send, "clear")
        final = self.send(path + "/actions", step(4, "approve"), "reviewer")
        self.assertIsNone(final["defectId"])
        self.assertEqual(final["status"], "approved")
        self.assertEqual(self.send("defects"), self.original)
        imagery.check_restore(self.db)

    def test_validate_scope_roles_images_and_links(self):
        task = register(self.send)
        first = batch(task)
        self.reject(403, "imagery", first, "manager")
        self.reject(403, "imagery", first, "reviewer")
        self.reject(403, "imagery", first, sid="S2")
        self.reject(404, "imagery", dict(first, taskId="a"*32))
        self.reject(404, "imagery", dict(first, deviceId="S2-D1"))
        self.reject(409, "imagery", dict(first, thermal=first["visible"]))
        self.reject(400, "imagery", dict(first, thermal=upload(b"invalid")))
        self.reject(400, "imagery", dict(first, actorId="a"*32))
        saved = self.send("imagery", first)
        path = "imagery/" + saved["id"]
        self.reject(404, path, role="manager", sid="S2")
        self.reject(409, "imagery", dict(first, requestId="second"))
        self.reject(409, "imagery", dict(first, thermal=batch(task, 2)["thermal"]))
        self.reject(409, path + "/actions", step(1, "compare"))
        self.reject(400, path + "/actions", step(1, "interpret", x=True))
        self.reject(400, path + "/actions", step(1, "interpret", y=1001))
        self.send(path + "/actions", step(1, "interpret"))
        second = batch(task, 2)
        self.reject(409, path + "/recapture", dict(second, deviceId="S1-D2"))
        self.reject(409, path + "/recapture", dict(second, thermal=first["visible"]))
        self.assertEqual(self.send(path + "/recapture", second)["version"], 3)
        self.reject(400, path + "/actions", step(3, "compare", categoryId="BOX-DISPLAY"))
        self.reject(409, path + "/actions", step(3, "compare", categoryVersion=2))
        self.assertEqual(self.send(path)["version"], 3)
        ref = saved["history"][0]["visible"]
        file_path = path + "/photos/" + ref["id"]
        self.assertEqual(self.send(file_path, role="manager")[2], png(pixels=bytes((0, 10, 1, 1))))
        self.reject(404, file_path, role="manager", sid="S2")
        self.reject(404, path + "/photos/" + "0"*32)

    def test_account_cannot_review_own_finding_after_role_change(self):
        operator, reviewer = "a"*32, "b"*32
        path = submit(lambda p, b: self.send(p, b, actor=operator))
        self.assertEqual(self.send(path, role="reviewer", actor=operator)["allowedActions"], [])
        self.reject(403, path + "/actions", step(4, "approve"), "reviewer", operator)
        self.reject(403, path + "/actions", step(4, "approve"), "reviewer")
        self.send(path + "/actions", step(4, "approve"), "reviewer", reviewer)
        self.reject(403, path + "/actions", step(4, "approve"), "reviewer", "c"*32)
        imagery.check_restore(self.db)

    def test_category_is_rechecked_and_historical_references_are_retained(self):
        path = submit(self.send) + "/actions"
        updated = dict(version=1, enabled=True, limitHours=9, reason="虚构更名", name="虚构热异常")
        defects.categories.save(self.db, "S1", "INV-TEMP", "operator", updated)
        self.reject(409, path, step(4, "approve"), "reviewer")
        self.assertEqual(self.original, self.send("defects"))
        self.send(path, step(4, "return"), "reviewer")
        self.send(path, step(5, "compare", categoryVersion=2))
        saved = self.send(path, step(6, "approve"), "reviewer")
        self.assertEqual([s["categoryName"] for s in saved["history"] if "categoryName" in s],
                         ["温度异常", "虚构热异常"])
        defects.categories.save(self.db, "S1", "INV-TEMP", "operator", dict(updated, version=2, enabled=False))
        self.assertEqual(self.send(path, step(6, "approve"), "reviewer"), saved)
        self.assertEqual(self.send("defects/" + saved["defectId"])["categoryName"], "虚构热异常")
        imagery.check_restore(self.db)

    def test_corruption_detected_even_when_binary_remains_a_valid_image(self):
        path = submit(self.send)
        approved = self.send(path + "/actions", step(4, "approve"), "reviewer")
        self.db.commit()
        for statement in (
            "UPDATE imagery_files SET content=(SELECT content FROM imagery_files WHERE kind='thermal' "
            "AND version=1) WHERE kind='visible' AND version=1",
            "DELETE FROM imagery_files WHERE version=3",
            "UPDATE imagery_steps SET fields='[]' WHERE version=2",
            "UPDATE imagery_steps SET version=7 WHERE version=5",
            "UPDATE imagery_cases SET status='pending'",
            "UPDATE imagery_cases SET defectId=NULL",
            "UPDATE defects_records SET deviceId='S1-D2' WHERE id='" + approved["defectId"] + "'",
            "DELETE FROM aerial_history WHERE version=3",
        ):
            with self.subTest(table=statement.split()[1]):
                self.assertGreater(self.db.execute(statement).rowcount, 0)
                with self.assertRaises(Problem) as error:
                    imagery.check_restore(self.db)
                self.assertEqual(error.exception.status, 409)
                self.assertNotIn(approved["id"], str(error.exception))
                self.db.rollback()
                imagery.check_restore(self.db)

    def test_skipped_blob_or_creation_step_leaves_no_partial_results(self):
        task = register(self.send)
        self.db.commit()
        self.db.execute("CREATE TRIGGER skip_blob BEFORE INSERT ON imagery_files WHEN new.kind='thermal' "
                        "BEGIN SELECT RAISE(IGNORE); END")
        self.reject(409, "imagery", batch(task))
        for table in ("imagery_cases", "imagery_steps", "imagery_files"):
            self.assertEqual(self.db.execute("SELECT count(*) FROM " + table).fetchone()[0], 0)
        self.db.execute("DROP TRIGGER skip_blob")
        path = "imagery/" + self.send("imagery", batch(task))["id"]
        self.send(path + "/actions", step(1, "interpret"))
        other = register(self.send, "2")
        self.send(path + "/recapture", batch(other, 2))
        self.send(path + "/actions", step(3, "compare"))
        self.db.execute("CREATE TRIGGER skip_step BEFORE INSERT ON imagery_steps WHEN new.action='approve' "
                        "BEGIN SELECT RAISE(IGNORE); END")
        self.reject(409, path + "/actions", step(4, "approve"), "reviewer")
        self.assertEqual(self.send(path)["version"], 4)
        self.assertEqual(self.send("defects"), self.original)
        self.assertTrue(self.db.in_transaction)
