"""复核虚构月检。回查原件、冲突、角色、重复投递和旧库升级。"""
from datetime import datetime, timedelta
import unittest
from uuid import uuid4

from domain import report_snapshot
from modules import checklists
from modules.checklists import test_checklists


class MonthlyReviewTest(unittest.TestCase):
    call = test_checklists.ChecklistsTest.call
    rejected = test_checklists.ChecklistsTest.rejected
    create = test_checklists.ChecklistsTest.create
    answers = test_checklists.ChecklistsTest.answers

    def setUp(self):
        test_checklists.ChecklistsTest.setUp(self)
        self.form = "form?month=2026-10"
        self.original = self.call(self.form)
        self.path = "reports/" + self.original["id"]
        self.review = self.path + "/review"
        self.digest = self.original["review"]["sourceDigest"]

    def command(self, action="return", version=0, note="虚构说明"):
        return dict(action=action, requestId=uuid4().hex, version=version, note=note,
                    sourceDigest=self.digest, reportVersion=self.original["version"])

    def test_return_supplement_twice_confirm_and_read_original_exports(self):
        raw = self.original.copy()
        self.assertEqual(raw.pop("review"), dict(status="pending", version=0, sourceDigest=self.digest))
        self.assertEqual(self.digest, report_snapshot(raw))
        self.assertEqual(raw["issues"], 1)
        query = "?itemId=S1-CKI2"
        initial = self.call("history" + query)
        export = "export" + query + "&snapshot=" + initial["snapshot"]
        csv = self.call(export)
        single = self.call(self.path + "/export")
        other = self.call("history", sid="S2", role="manager")
        expected = dict(stationId="S1", reportId=raw["id"], reportVersion=raw["version"],
                        project=raw["project"], month=raw["month"], version=0, status="pending",
                        sourceDigest=self.digest, history=[])
        self.assertEqual(self.call(self.review), expected)
        first = self.command(note="  虚构说明\n需要复查  ")
        steps = ((first, "reviewer", "returned"),
                 (self.command("supplement", 1), "operator", "pending"),
                 (self.command("return", 2), "reviewer", "returned"),
                 (self.command("supplement", 3, "补" * 500), "operator", "pending"),
                 (self.command("confirm", 4, ""), "reviewer", "confirmed"))
        for i, (body, role, status) in enumerate(steps, 1):
            saved = self.call(self.review, body, role)
            at = saved["history"][-1]["at"]
            self.assertEqual(datetime.fromisoformat(at).utcoffset(), timedelta(hours=8))
            expected.update(version=i, status=status)
            expected["history"].append(dict(version=i, action=body["action"], note=body["note"].strip(),
                                            requestId=body["requestId"], role=role, at=at, status=status))
            self.assertEqual(saved, expected)
            changes = self.db.total_changes
            self.assertEqual(self.call(self.review, body, role), expected)
            self.assertEqual(self.call(self.review, dict(first, note=first["note"].strip()), "reviewer"), expected)
            self.assertEqual(self.db.total_changes, changes)
            self.assertEqual(self.call(self.review, role="manager"), expected)
            summary = dict(version=i, status=status, sourceDigest=self.digest)
            self.assertEqual(self.call(self.path), dict(raw, review=summary))
            self.assertEqual(self.call(self.form), dict(raw, review=summary))
            self.assertEqual(self.call("reports" + query)[0]["review"], summary)
            self.assertEqual(self.call("history" + query), dict(initial, reports=[
                dict(initial["reports"][0], review=summary)]))
            self.assertEqual(self.call(export), csv)
            self.assertEqual(self.call(self.path + "/export"), single)
            self.assertEqual(self.call("history", sid="S2", role="manager"), other)
        self.rejected(409, self.path, dict(action="save", version=raw["version"], answers=[]))
        for body, role, _ in steps:
            self.rejected(409, self.review, dict(body, requestId=uuid4().hex, version=5), role)
        self.assertEqual(self.call(self.review), expected)

    def test_wrong_state_role_station_version_digest_and_request_collision(self):
        ask = self.command()
        self.rejected(403, self.review, ask)
        self.rejected(403, self.review, ask, "manager")
        self.rejected(403, self.review, self.command("supplement"), "reviewer")
        self.rejected(403, self.review, sid="S2")
        self.rejected(404, self.review, sid="S2", role="manager")
        self.rejected(404, "reports/missing/review", ask, "reviewer")
        self.rejected(405, self.review, ask, "reviewer", method="PUT")
        self.rejected(409, self.review, self.command("supplement"))
        for change in (dict(sourceDigest="0" * 64), dict(reportVersion=2), dict(version=1)):
            self.rejected(409, self.review, dict(ask, **change), "reviewer")
        pending = self.call(self.review)
        self.assertEqual(pending["history"], [])
        returned = self.call(self.review, ask, "reviewer")
        before = self.db.total_changes
        for change in (dict(action="confirm"), dict(note="另一次"), dict(version=1),
                       dict(requestId=uuid4().hex), dict(sourceDigest="f" * 64), dict(reportVersion=2)):
            self.rejected(409, self.review, dict(ask, **change), "reviewer")
        self.rejected(409, self.review, dict(ask, action="supplement", version=1))
        self.rejected(409, self.review, self.command("confirm", 1), "reviewer")
        self.rejected(409, self.review, self.command("return", 1), "reviewer")
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(self.call(self.review), returned)

    def test_invalid_payloads_do_not_create_a_review(self):
        ask = self.command()
        before = self.db.total_changes
        invalid = [dict(ask, **{key: value}) for key, values in {
            "version": [None, False, 0.0, -1, "0"],
            "reportVersion": [True, 0, 1.0, "1"],
            "requestId": [None, "A" * 32, "x", "1" * 33, 99],
            "sourceDigest": [None, ["1"], "1" * 63, "a" * 65, "A" * 64],
            "action": [[], "archive", "save"],
            "note": ["", "\n ", "文" * 501, "a\x00b", "\ud800", [], 1, None],
        }.items() for value in values]
        invalid.extend([{key: value for key, value in ask.items() if key != missing} for missing in ask])
        invalid.extend([[], dict(ask, role="reviewer")])
        for body in invalid:
            with self.subTest(body=body):
                self.rejected(400, self.review, body, "reviewer")
        self.rejected(400, self.review, self.command("supplement", 1, "\t "))
        self.rejected(400, self.review + "?month=2026-10")
        self.rejected(400, self.review + "?x", ask, "reviewer")
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(self.call(self.review)["version"], 0)

    def test_draft_lock_and_distinct_submission_version(self):
        template = self.call()
        self.assertNotIn("review", template)
        draft = self.call("reports", self.create())
        path = "reports/" + draft["id"]
        self.assertNotIn("review", draft)
        self.assertNotIn("review", self.call("history")["reports"][0])
        self.rejected(409, path + "/review")
        self.rejected(409, path + "/review", self.command(), "reviewer")
        submitted = self.call(path, dict(version=1, action="submit", answers=self.answers(template)))
        self.assertEqual(submitted["version"], 2)
        self.assertEqual(submitted["review"]["version"], 0)
        cmd = dict(self.command("confirm"), reportVersion=2, sourceDigest=submitted["review"]["sourceDigest"])
        self.rejected(409, self.review, cmd, "reviewer")
        state = self.call(path + "/review", cmd, "reviewer")
        self.assertEqual((state["reportVersion"], state["version"], state["status"]), (2, 1, "confirmed"))
        self.assertEqual(self.call(self.form), self.original)
        self.rejected(409, "reports", self.create(action="submit", answers=self.answers(template)))

    def test_upgrade_existing_submissions_and_reopen(self):
        self.db.execute("DROP TABLE checklists_reviews")
        before = self.db.execute("SELECT * FROM checklists_reports ORDER BY stationId").fetchall()
        checklists.initialize(self.db)
        self.assertEqual(self.call(self.form), self.original)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM checklists_reviews").fetchone()[0], 0)
        saved = self.call(self.review, self.command("confirm"), "reviewer")
        checklists.initialize(self.db)
        self.assertEqual(self.db.execute("SELECT * FROM checklists_reports ORDER BY stationId").fetchall(), before)
        self.assertEqual(self.call(self.review), saved)
        self.assertEqual(self.db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_source_mismatch_does_not_attach_review_to_changed_report(self):
        self.call(self.review, self.command(), "reviewer")
        self.db.execute("UPDATE checklists_reports SET project=? WHERE id=?", ("其他示例部", self.original["id"]))
        self.assertIsNone(self.call(self.path)["review"])
        self.assertIsNone(self.call("reports")[0]["review"])
        for stage in ("pending", "returned", "confirmed"):
            query = "?reviewStatus=" + stage
            self.assertEqual(self.call("reports" + query), [])
            self.assertEqual(self.call("history" + query)["reports"], [])
            self.rejected(404, "export" + query)
        self.rejected(409, self.review)
        self.rejected(409, self.review, self.command("supplement", 1))
        self.assertIn("其他示例部", self.call(self.path + "/export")[2])

    def test_review_filter_preserves_original_export_and_detects_a_new_round(self):
        raw = self.call("history")
        original_csv = self.call("export?snapshot=" + raw["snapshot"])
        pending = "?reviewStatus=pending"
        first = self.call("history" + pending)
        url = "export" + pending + "&snapshot=" + first["snapshot"]
        self.assertNotEqual(raw["snapshot"], first["snapshot"])
        self.assertEqual(self.call(url), original_csv)
        self.rejected(409, "export?snapshot=" + first["snapshot"])
        self.call(self.review, self.command(), "reviewer")
        self.rejected(409, url)
        self.assertEqual(self.call("history" + pending)["reports"], [])
        self.call(self.review, self.command("supplement", 1))
        again = self.call("history" + pending)
        self.assertEqual(again["reports"][0]["review"]["version"], 2)
        self.assertNotEqual(first["snapshot"], again["snapshot"])
        self.rejected(409, url)
        self.assertEqual(self.call("export" + pending + "&snapshot=" + again["snapshot"]), original_csv)
        self.assertEqual(self.call("export?snapshot=" + raw["snapshot"]), original_csv)
        self.assertEqual(self.call("history")["summary"], raw["summary"])

    def test_invalid_last_review_is_never_pending(self):
        self.call(self.review, self.command(), "reviewer")
        for action, role in (("return", "operator"), ("supplement", "operator"), ("unknown", "reviewer")):
            self.db.execute("UPDATE checklists_reviews SET action=?, role=?", (action, role))
            self.assertIsNone(self.call(self.form)["review"])
            self.assertIsNone(self.call("history")["reports"][0]["review"])
            self.assertEqual(self.call("reports?reviewStatus=pending"), [])
            self.assertEqual(self.call("history?reviewStatus=returned")["reports"], [])
            self.rejected(404, "export?reviewStatus=pending")

    def test_review_filter_combines_with_status_month_and_matching_items(self):
        self.call(self.review, self.command(), "reviewer")
        saved = self.call("reports", self.create(action="submit", answers=self.answers(self.call())))
        self.call("reports/" + saved["id"] + "/review",
                  dict(self.command("confirm"), reportVersion=saved["version"],
                       sourceDigest=saved["review"]["sourceDigest"]), "reviewer")
        self.call("reports", self.create(month="2026-12", action="submit", answers=self.answers(self.call())))
        self.call("reports", self.create(month="2027-01"))
        changes = self.db.total_changes
        all_rows = self.call("history")
        self.assertEqual(len(all_rows["reports"]), 4)
        self.assertEqual(all_rows["summary"]["reportCount"], 3)
        self.assertEqual(all_rows["options"]["reviewStatuses"], ["pending", "returned", "confirmed"])
        for month, stage in (("2026-10", "returned"), ("2026-11", "confirmed"), ("2026-12", "pending")):
            query = "?reviewStatus=" + stage + "&itemId=S1-CKI2&status=submitted"
            result = self.call("history" + query)
            self.assertEqual(result["options"]["months"], [month])
            self.assertEqual([r["month"] for r in result["reports"]], [month])
            self.assertEqual([r["month"] for r in self.call("reports" + query)], [month])
            self.assertEqual(result["summary"]["reportCount"], 1)
            self.assertEqual(result["summary"]["total"], 1)
            self.assertEqual(result["summary"]["categories"][0]["total"], 1)
            rows = self.call("export" + query + "&snapshot=" + result["snapshot"])[2].splitlines()
            self.assertEqual(len(rows), 2)
            self.assertIn(month, rows[1])
            self.assertIn("S1-CKI2", rows[1])
            self.assertEqual(self.call("history" + query + "&month=2027-01")["reports"], [])
            self.assertEqual(self.call("history" + query.replace("submitted", "draft"))["reports"], [])
        self.assertEqual(self.db.total_changes, changes)
        for base in ("reports", "history", "export"):
            for value in ("", "unknown", "all", "pending&reviewStatus=returned"):
                self.rejected(400, base + "?reviewStatus=" + value)
            self.rejected(403, base + "?reviewStatus=pending", sid="S2")
        self.rejected(409, "export?status=draft&reviewStatus=returned")


if __name__ == "__main__":
    unittest.main()
