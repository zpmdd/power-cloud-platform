"""巡检的动作序列由最初的文字工单延续至今。"""
import copy
import json
import unittest
from unittest.mock import Mock

import testkit
import domain


class TaskHistoryTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        domain.initialize(self.db)
        self.task = domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P1"})

    def act(self, action, role):
        self.task = domain.change_task(self.db, "S1", self.task["id"], role,
                                       dict(action=action, note="虚构核对", version=self.task["version"]))

    def test_object_completion_belongs_to_its_submission(self):
        device = dict(kind="device", id="S1-D1", name="虚构逆变器")
        area = dict(kind="area", name="虚构方阵")
        items = [dict(id=f"item-{i}", standardId="demo", standardVersion=1, name=f"虚构检查项{i}",
                      inputType="text", inspectionObject=owner)
                 for i, owner in enumerate((device, area, device), 1)]
        task = domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P1"},
                                  snapshot=dict(planVersion=1, inspectionItems=items, answers=[]))
        states = [dict(itemId="item-1", completed=True), dict(itemId="item-2", completed=False)]
        body = dict(action="submit", note="虚构现场记录", version=task["version"],
                    answers=[dict(itemId=item["id"], value="虚构记录") for item in items],
                    inspectionRecord=dict(objectCompletion=states))
        task = domain.change_task(self.db, "S1", task["id"], "operator", body)
        self.assertEqual(task["history"][-1]["inspectionRecord"]["objectCompletion"], states)
        task = domain.change_task(self.db, "S1", task["id"], "reviewer",
                                  dict(action="return", note="虚构补报", version=task["version"]))
        body["version"] = task["version"]
        body["inspectionRecord"] = dict(objectCompletion=[dict(itemId="item-2", completed=True)])
        saved = domain.change_task(self.db, "S1", task["id"], "operator", body)
        self.assertEqual(saved["history"][1]["inspectionRecord"]["objectCompletion"], states)
        self.assertEqual(saved["history"][-1]["inspectionRecord"], body["inspectionRecord"])

    def test_original_text_task_remains_actionable(self):
        self.assertNotIn("planVersion", self.task)
        self.assertIs(domain.task_summary(self.task), self.task)
        for action, role in (("submit", "operator"), ("return", "reviewer"),
                             ("submit", "operator"), ("archive", "reviewer")):
            self.act(action, role)
            self.assertTrue(domain.valid_task_history(self.task))
            self.assertNotIn("historyIncomplete", domain.task_summary(self.task))

    def test_incomplete_history_is_only_masked_in_the_summary(self):
        for history in (None, {}, [], [None], ["assign"], [{"action": "assign"}]):
            with self.subTest(history=history):
                task = dict(self.task, history=history)
                summary = domain.task_summary(task)
                self.assertEqual(summary, dict(task, history=[], historyIncomplete=True))
                self.assertIs(task["history"], history)
        self.task.pop("history")
        self.assertTrue(domain.task_summary(self.task)["historyIncomplete"])
        self.assertNotIn("history", self.task)

    def test_gaps_wrong_actors_and_unreachable_transitions(self):
        self.act("submit", "operator")
        self.act("return", "reviewer")
        events = self.task["history"]
        for patch in (dict(version=4), dict(status="archived"), dict(version=True),
                      dict(history=events[1:], version=2)):
            self.assertFalse(domain.valid_task_history(dict(self.task, **patch)))
        for pos, patch in ((0, dict(role="manager")), (1, dict(action=[])), (1, dict(at="无时间")),
                           (1, dict(note=None)), (1, dict(action="archive", role="reviewer")),
                           (2, dict(action="assign")), (2, dict(role="operator"))):
            with self.subTest(pos=pos, patch=patch):
                altered = copy.deepcopy(self.task)
                altered["history"][pos].update(patch)
                self.assertFalse(domain.valid_task_history(altered))

    def test_reject_before_saving_photos(self):
        raw = json.dumps(dict(self.task, history=None))
        self.db.execute("UPDATE tasks SET data=?", (raw,))
        save = Mock()
        with self.assertRaises(domain.Problem) as caught:
            domain.change_task(self.db, "S1", self.task["id"], "operator",
                               dict(action="submit", version=1, note="虚构核对", photos=[]), save_photos=save)
        self.assertEqual(caught.exception.status, 409)
        save.assert_not_called()
        self.assertEqual(self.db.execute("SELECT data FROM tasks").fetchone()[0], raw)

    def test_missing_frozen_items_do_not_turn_into_a_text_task(self):
        task = dict(self.task, planVersion=1)
        text = dict(id="A", name="虚构项目", inputType="text")
        self.assertTrue(domain.valid_task_items(dict(task, inspectionItems=[text])))
        self.assertTrue(domain.valid_task_items(self.task))
        for fields in ({}, {"inspectionItems": []}, {"inspectionItems": None},
                       {"inspectionItems": [text, text]}, {"inspectionItems": [None]},
                       {"inspectionItems": [dict(text, inputType="choice")]}):
            with self.subTest(fields=fields):
                incomplete = dict(task, **fields)
                summary = domain.task_summary(incomplete)
                self.assertTrue(summary["itemsIncomplete"])
                self.assertEqual(summary["history"], task["history"])
                self.assertNotIn("historyIncomplete", summary)
                raw = json.dumps(incomplete)
                self.db.execute("UPDATE tasks SET data=?", (raw,))
                with self.assertRaises(domain.Problem) as caught:
                    self.act("submit", "operator")
                self.assertEqual(caught.exception.status, 409)
                self.assertEqual(self.db.execute("SELECT data FROM tasks").fetchone()[0], raw)

    def assigned_form(self):
        items = [dict(id=key, name="虚构项目", inputType="text") for key in ("A", "B", "C")]
        return domain.change_task(self.db, "S1", None, "operator", dict(planId="S1-P1"),
                                  snapshot=dict(planVersion=1, inspectionItems=items, answers=[]))

    def test_new_form_detects_missing_items_before_first_submission(self):
        form = self.assigned_form()
        self.assertRegex(form["inspectionSnapshot"], r"^[0-9a-f]{64}$")
        items = form["inspectionItems"]
        for fields in (dict(inspectionItems=items[:2]), dict(inspectionItems=items[::-1]),
                       dict(inspectionItems=[dict(items[0], name="改名"), *items[1:]]),
                       dict(planVersion=2), dict(inspectionSnapshot=None)):
            with self.subTest(fields=fields):
                damaged = dict(form, **fields)
                self.assertTrue(domain.task_summary(damaged)["itemsIncomplete"])
        original = json.dumps(dict(form, inspectionItems=items[:2]))
        self.db.execute("UPDATE tasks SET data=? WHERE id=?", (original, form["id"]))
        with self.assertRaises(domain.Problem) as caught:
            domain.change_task(self.db, "S1", form["id"], "operator", dict(
                action="submit", note="虚构填报", version=1,
                answers=[dict(itemId=key, value="样例") for key in ("A", "B")]))
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(self.db.execute("SELECT data FROM tasks WHERE id=?", (form["id"],)).fetchone()[0], original)

    def test_old_submissions_match_frozen_ids_and_latest_values(self):
        form = self.assigned_form()
        form.pop("inspectionSnapshot")
        self.db.execute("UPDATE tasks SET data=? WHERE id=?", (json.dumps(form), form["id"]))

        def submit(version, value):
            return domain.change_task(self.db, "S1", form["id"], "operator", dict(
                action="submit", note="虚构填报", version=version,
                answers=[dict(itemId=key, value=value) for key in ("B", "C", "A")]))

        first = submit(1, "初稿")
        text = {k: v for k, v in first.items() if k not in ("answers", "planVersion", "inspectionItems")}
        self.assertTrue(domain.task_summary(text)["itemsIncomplete"])
        self.task = first
        self.act("return", "reviewer")
        revised = submit(3, "补充")
        self.assertNotIn("inspectionSnapshot", revised)
        self.assertTrue(domain.valid_task_items(revised))
        self.assertTrue(domain.valid_task_items(dict(revised, answers=revised["answers"][::-1])))
        cropped = dict(revised, inspectionItems=revised["inspectionItems"][:-1])
        wrong_value = dict(revised, answers=first["answers"])
        missing = copy.deepcopy(revised)
        missing["history"][1]["answers"].pop()
        swapped = copy.deepcopy(revised)
        swapped["history"][3]["answers"][0]["itemId"] = "D"
        for damaged in (cropped, wrong_value, missing, swapped):
            summary = domain.task_summary(damaged)
            self.assertTrue(summary["itemsIncomplete"])
            self.assertEqual(summary["history"], damaged["history"])
            self.assertEqual(summary["answers"], damaged["answers"])
            raw = json.dumps(damaged)
            self.db.execute("UPDATE tasks SET data=? WHERE id=?", (raw, form["id"]))
            with self.assertRaises(domain.Problem) as caught:
                domain.change_task(self.db, "S1", form["id"], "reviewer", dict(action="archive", version=4))
            self.assertEqual(caught.exception.status, 409)
            self.assertEqual(self.db.execute("SELECT data FROM tasks WHERE id=?", (form["id"],)).fetchone()[0], raw)
