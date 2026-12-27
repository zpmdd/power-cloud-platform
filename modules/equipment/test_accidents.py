"""仅用内存中的虚构事件核对自述和原事件类型。"""
import unittest

from modules import equipment


AT = "2026-12-15T10:00:00+08:00"
EVENT = dict(project="虚构项目", occurredAt="2026-12-12T09:00", description="虚构事件记录")


class AccidentTests(unittest.TestCase):
    def test_current_declarations_are_independent_of_event_types(self):
        categories = ("person", "equipment", "traffic", "fire")
        original = ("person", "equipment", "other", "fire")
        events = [equipment._event("demo", category, dict(EVENT, type=kind, accidentType=category), AT)
                  for kind, category in zip(original, categories)]
        self.assertEqual(tuple(e["type"] for e in events), original)
        plain = equipment._event("demo", "original", dict(EVENT, type="fire"), AT)
        self.assertNotIn("accidentType", plain)
        self.assertEqual(equipment.accident_counts([*events, plain]), dict.fromkeys(categories, 1))

    def test_self_report_and_event_progress(self):
        body = dict(EVENT, type="other", accidentType="traffic")
        event = equipment._event("demo", "sample", body, AT)
        equipment._advance(event, "operator", dict(version=1, action="analyze", note="虚构进度记录"), AT)
        self.assertEqual((event["status"], event["type"], event["accidentType"]), ("analyzed", "other", "traffic"))
        self.assertEqual(equipment.accident_counts([event]), {"traffic": 1})
