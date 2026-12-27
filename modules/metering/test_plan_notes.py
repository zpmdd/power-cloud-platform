"""仅用虚构文本核对年度备注的独立版本。"""
import unittest

from modules.metering.plan_notes import revision


class PlanNotesTest(unittest.TestCase):
    def test_note_revisions(self):
        initial = dict(version=0, note=None)
        first = revision(initial, dict(version=0, note=" 虚构年度安排 "))
        revised = revision(first, dict(version=1, note="虚构年度安排\r\n分期调整"))
        cleared = revision(revised, dict(version=2, note=None))
        self.assertEqual(first, dict(version=1, note="虚构年度安排"))
        self.assertEqual(revised, dict(version=2, note="虚构年度安排\n分期调整"))
        self.assertEqual(cleared, dict(version=3, note=None))
