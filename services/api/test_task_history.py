"""巡检的动作序列由最初的文字工单延续至今。"""
import copy
import json
import sqlite3
import unittest
from unittest.mock import Mock

import domain


class TaskHistoryTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        domain.initialize(self.db)
        self.task = domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P1"})

    def act(self, action, role):
        self.task = domain.change_task(self.db, "S1", self.task["id"], role,
                                       dict(action=action, note="虚构核对", version=self.task["version"]))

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
