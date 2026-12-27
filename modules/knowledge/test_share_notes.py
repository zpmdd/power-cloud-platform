"""共享说明的虚构内存正例，不读写业务库。"""
import unittest

from modules.knowledge.share_notes import _revision


class ShareNotesTest(unittest.TestCase):
    def test_example_revisions_keep_the_same_share_and_preserve_the_previous_text(self):
        target = dict(stationId="demo", id="example-demo", source="example", sourceVersion=None,
                      version=1, shared=True, categoryVersion=1)
        first = _revision(target, [], "operator", dict(
            target, noteVersion=0, note=" 虚构案例的首版说明 ", reason="首次登记", confirmed=True))
        second = _revision(target, [first], "operator", dict(
            target, noteVersion=1, note="虚构案例的第二版说明", reason=" 补充说明 ", confirmed=True))

        self.assertEqual((first["noteVersion"], first["previousNote"]), (1, None))
        self.assertEqual((second["noteVersion"], second["previousNote"], second["note"]),
                         (2, "虚构案例的首版说明", "虚构案例的第二版说明"))
        self.assertEqual((first["shareVersion"], second["shareVersion"], second["reason"]), (1, 1, "补充说明"))
        self.assertTrue(second["changedAt"])
