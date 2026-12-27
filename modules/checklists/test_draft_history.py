"""只读虚构内存月表和既存履历，不办理填报或撤回。"""
import json
import unittest

from domain import report_snapshot
from modules import checklists
from modules.checklists import draft_history


class DraftHistoryTest(unittest.TestCase):
    def setUp(self):
        self.project = "example-project"
        category = dict(categoryId="group", category="虚构原类别", categoryVersion=2, version=1)
        items = [dict(category, id="a", name="虚构原目录"), dict(category, id="b", name="虚构原索引")]
        at = "2026-10-01T09:00:00+08:00"
        self.row = dict(stationId="demo", id="example-report", project="虚构项目部", month="2026-10",
                        templateVersion=4, snapshot=json.dumps(items), createdAt=at, submittedAt=None,
                        status="draft", version=3, updatedAt="2026-10-03T09:00:00+08:00",
                        answers=json.dumps({"a": dict(result="issue", note="虚构原备注"),
                                            "b": dict(result="", note="虚构待填说明")}))
        self.original = checklists._report(self.row)
        self.withdrawal = dict(projectId=self.project, version=4, action="withdraw", role="operator",
                               at="2026-10-04T09:00:00+08:00", reason="虚构重复录入",
                               requestId="a" * 32, snapshot=json.dumps(self.original))

    def test_withdrawn_month_keeps_original_form_and_only_known_versions(self):
        original = draft_history.timeline(self.original, self.project, [])
        self.assertEqual(original["history"], [])
        saved = checklists._report(dict(self.row, status="withdrawn", version=4, updatedAt=self.withdrawal["at"]))
        view = draft_history.timeline(saved, self.project, [self.withdrawal])
        event, = view["history"]
        self.assertEqual(event["draft"], self.original)
        self.assertEqual((event["draft"]["version"], event["version"], event["at"]), (3, 4, saved["updatedAt"]))
        self.assertEqual(view["current"]["items"][1]["note"], "虚构待填说明")
        self.assertEqual(view["sourceDigest"], report_snapshot(dict(projectId=self.project, current=saved,
                                                                    history=[event])))
        filters = checklists._report_filters(dict(status=["withdrawn"], month=["2026-10"], itemId=["a"]))
        result = checklists.history_view("demo", [saved], filters)
        match, = result["reports"]
        self.assertEqual((match["id"], match["version"], match["total"]), (saved["id"], 4, 2))
        self.assertEqual(match["matchingItems"], self.original["items"][:1])
        self.assertEqual((result["summary"]["reportCount"], result["summary"]["total"]), (0, 0))

    def test_same_number_refill_and_returned_submission_keep_separate_snapshots(self):
        at = "2026-10-05T09:00:00+08:00"
        answers = checklists._answers(self.original["items"], [dict(id="b", result="ok", note="虚构本次备注")])
        first = checklists._report(dict(self.row, version=5, updatedAt=at, answers=json.dumps(answers)))
        events = [self.withdrawal, dict(projectId=self.project, version=5, action="refill", role="operator",
                                        at=at, reason=None, requestId="b" * 32, snapshot=json.dumps(first))]
        view = draft_history.timeline(first, self.project, events)
        self.assertEqual(view["current"]["items"][0]["note"], "")
        self.assertEqual((view["current"]["filled"], view["current"]["issues"]), (1, 0))
        submitted_at = "2026-11-01T10:00:00+08:00"
        submitted = checklists._report(dict(self.row, status="submitted", version=6, updatedAt=submitted_at,
                                            submittedAt=submitted_at,
                                            answers=json.dumps(dict(answers, a=dict(result="ok", note="")))))
        returned = dict(submitted, review=dict(status="returned", version=1, sourceDigest=report_snapshot(submitted)))
        history = draft_history.timeline(returned, self.project, events)
        self.assertEqual([e["draft"] for e in history["history"]], [self.original, first])
        self.assertNotIn("sourceDigest", history)
        self.assertEqual(history["current"], returned)
        report = checklists.history_view("demo", [returned], dict(month="2026-10", reviewStatus="returned"))
        self.assertEqual((report["summary"]["reportCount"], report["summary"]["ok"]), (1, 2))

    def test_note_only_refill_keeps_blank_results_and_prior_version_digests(self):
        original = draft_history.timeline(self.original, self.project, [])
        saved = checklists._report(dict(self.row, status="withdrawn", version=4, updatedAt=self.withdrawal["at"]))
        withdrawn = draft_history.timeline(saved, self.project, [self.withdrawal])
        answers = checklists._answers(saved["items"], [dict(id="b", result="", note="  虚构新说明  ")])
        at = "2026-10-06T09:00:00+08:00"
        first = checklists._report(dict(self.row, version=5, updatedAt=at, answers=json.dumps(answers)))
        event = dict(projectId=self.project, version=5, action="refill", role="operator",
                     at=at, reason=None, requestId="c" * 32, snapshot=json.dumps(first))
        view = draft_history.timeline(first, self.project, [self.withdrawal, event])
        self.assertEqual([(i["result"], i["note"]) for i in first["items"]], [("", ""), ("", "虚构新说明")])
        self.assertEqual((first["filled"], first["issues"]), (0, 0))
        self.assertEqual(view["history"][0]["draft"]["items"][0]["note"], "虚构原备注")
        self.assertEqual(draft_history.prior_digest(view, 0), original["sourceDigest"])
        self.assertEqual(draft_history.prior_digest(view, 1), withdrawn["sourceDigest"])
