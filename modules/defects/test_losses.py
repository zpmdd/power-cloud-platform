"""消缺时只能补报未知损失。初报、每次送审和最终确认可分别核对。"""
from unittest.mock import patch

from modules import defects

if __package__:
    from .test_defects import DefectCase, REPORT
else:
    from test_defects import DefectCase, REPORT


class LossTest(DefectCase):
    def step(self, item, action, **fields):
        role = "reviewer" if action in ("return", "archive") else "operator"
        body = dict(action=action, version=item["version"], note="虚构核对", **fields)
        result = self.call(item["id"] + "/actions", body, role)
        self.assertEqual(result["history"][:-1], item["history"])
        return result

    def test_only_latest_supplement_can_be_confirmed_and_zero_counts(self):
        for amount in (0, 10**9):
            item = self.call(body=REPORT)
            path = item["id"] + "/actions"
            first = self.step(item, "submit", proposedLostKwh=7)
            self.assertIsNone(first["lostKwh"])
            returned = self.step(first, "return")
            work = self.step(returned, "progress")
            submitted = self.step(work, "submit", proposedLostKwh=amount)
            self.assertEqual(submitted["history"][-1]["proposedLostKwh"], amount)
            self.assertIsNone(submitted["lostKwh"])
            before = self.call("stats/report")
            confirm = dict(action="archive", version=submitted["version"])
            self.reject(409, path, confirm, "reviewer")
            self.reject(409, path, dict(confirm, confirmLostKwh=7), "reviewer")
            approved = dict(confirm, confirmLostKwh=amount)
            self.reject(403, path, approved, "operator")
            self.reject(403, path, approved, "manager")
            self.reject(403, path, approved, "reviewer", "S2")
            self.assertEqual(self.call(item["id"]), submitted)
            done = self.step(submitted, "archive", confirmLostKwh=amount)
            self.assertEqual(done["lostKwh"], amount)
            self.assertEqual(done["history"][-1]["confirmedLostKwh"], amount)
            self.assertEqual(done["history"][1]["proposedLostKwh"], 7)
            self.assertEqual(self.call(item["id"] + "/history"), done["history"])
            self.reject(409, path, approved, "reviewer")
            self.reject(409, "stats/export?snapshot=" + before["snapshot"])
            self.assertEqual(next(x for x in self.call() if x["id"] == item["id"])["lostKwh"], amount)
            self.assertIsNone(self.db.execute("SELECT lostKwh FROM defects_records WHERE id=?", (item["id"],)).fetchone()[0])
            with self.db:
                defects.initialize(self.db)
            self.assertEqual(self.call(item["id"]), done)

    def test_return_never_carries_forward_a_proposal(self):
        first = self.step(self.call(body=REPORT), "submit", proposedLostKwh=9)
        returned = self.step(first, "return")
        submitted = self.step(returned, "submit")
        self.assertNotIn("proposedLostKwh", submitted["history"][-1])
        self.reject(409, first["id"] + "/actions",
                    dict(action="archive", version=4, confirmLostKwh=9), "reviewer")
        done = self.step(submitted, "archive")
        self.assertIsNone(done["lostKwh"])
        self.assertNotIn("confirmedLostKwh", done["history"][-1])
        self.assertEqual(done["history"][1]["proposedLostKwh"], 9)

    def test_reject_invalid_overwrite_wrong_action_and_rollback(self):
        for initial in (0, 5):
            original = self.call(body=dict(REPORT, lostKwh=initial))
            self.reject(409, original["id"] + "/actions",
                        dict(action="submit", version=1, note="虚构结果", proposedLostKwh=4))
            done = self.step(self.step(original, "submit"), "archive")
            self.assertEqual(done["lostKwh"], initial)
        item = self.call(body=REPORT)
        path = item["id"] + "/actions"
        for bad in (True, -1, None, 1.2, "0", 10**9 + 1):
            self.reject(400, path, dict(action="submit", version=1, note="虚构结果", proposedLostKwh=bad))
        self.reject(400, path, dict(action="progress", version=1, note="虚构记录", proposedLostKwh=7))
        self.reject(400, path, dict(action="submit", version=1, note="虚构记录", confirmLostKwh=7))
        with patch.object(defects.photos, "save", side_effect=RuntimeError):
            with self.assertRaises(RuntimeError):
                self.step(item, "submit", proposedLostKwh=4)
        self.assertEqual(self.call(item["id"]), item)
        submitted = self.step(item, "submit", proposedLostKwh=0)
        self.reject(400, path, dict(action="archive", version=2, confirmLostKwh=False), "reviewer")
        self.reject(400, path, dict(action="return", version=2, note="虚构退回", confirmLostKwh=0), "reviewer")
        self.assertEqual(self.call(item["id"]), submitted)
