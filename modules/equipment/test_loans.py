"""仅用虚构台账和独立内存库验证本机领还演练。"""
import sqlite3
import unittest
from contextlib import closing
from unittest.mock import patch
from urllib.parse import parse_qs

from domain import Problem
from modules import equipment


BORROW = dict(version=1, action="borrow", borrower="演示甲（虚构）", note="虚构领用")
PATH = "tools/S1-T2"


class LoanTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.addCleanup(self.db.close)
        clock = patch.object(equipment, "now", return_value="2028-02-28T23:59:59+08:00")
        self.now = clock.start()
        self.addCleanup(clock.stop)
        equipment.initialize(self.db)

    def call(self, path, body=None, method=None, db=None):
        uri, _, query = path.partition("?")
        return equipment.handle(db or self.db, method or ("POST" if body is not None else "GET"), "S1",
                                uri.split("/"), parse_qs(query, keep_blank_values=True), "operator", body or {})

    def denied(self, status, *args):
        with self.assertRaises(Problem) as err:
            self.call(*args)
        self.assertEqual(err.exception.status, status, str(err.exception))
        return str(err.exception)

    def create(self, code, **changes):
        fields = dict(project="虚构项目", name="虚构样品", code=code, status="stored",
                      lastCheckDate="2028-01-31", cycleMonths=1)
        return "tools/" + self.call("tools", {**fields, **changes})["id"]

    def test_midnight_rechecks_without_version_change_and_late_return(self):
        first = self.create("DEMO-A")
        second = self.create("DEMO-B")
        original = self.call(second)
        self.assertEqual(original["nextCheckDate"], "2028-02-29")
        self.assertEqual(original["loan"]["state"], "ready")
        loan = self.call(first + "/loans", BORROW)["loan"]
        self.assertEqual(loan["borrowedAt"], self.now.return_value)
        for day, reason in (("2028-02-29", "今日到期"), ("2028-03-01", "逾期")):
            with self.subTest(day=day):
                self.now.return_value = day + "T00:00:00+08:00"
                current = self.call(second)
                self.assertEqual(current["history"], original["history"])
                self.assertEqual(current["loan"]["asOf"], day)
                self.assertEqual(current["loan"]["state"], "blocked")
                message = self.denied(409, second + "/loans", BORROW)
                self.assertIn(reason, message)
                self.assertEqual(current["loan"]["reason"], message)
                self.assertEqual(self.call(first)["loan"]["state"], "borrowed")
                self.assertEqual(self.call(second)["version"], 1)
        saved = self.call(first + "/loans", dict(action="return", loanId=loan["loanId"], version=2))
        self.assertEqual(saved["loan"]["state"], "blocked")
        self.assertEqual(saved["dueStatus"], "overdue")
        self.assertEqual(saved["history"][-1]["movement"]["borrower"], BORROW["borrower"])
        self.assertIn("逾期", self.denied(409, first + "/loans", dict(BORROW, version=3)))

    def test_blocked_states_and_combined_filter(self):
        for code, reason, fields in (("A", "送检", dict(status="testing")),
                                     ("B", "报废", dict(status="retired")),
                                     ("C", "未登记", dict(lastCheckDate=None))):
            path = self.create("SAMPLE-" + code, **fields)
            self.assertIn(reason, self.denied(409, path + "/loans", BORROW))
            self.assertEqual(self.call(path)["version"], 1)
        self.assertEqual(self.call("tool-loans")["items"], [])
        results = self.call("tools?loanStatus=blocked&q=sample&status=stored&dueStatus=missing")
        self.assertTrue(results["supportsLoans"])
        self.assertEqual([row["code"] for row in results["items"]], ["SAMPLE-C"])
        self.assertEqual(self.call("tools?loanStatus=ready&q=sample")["items"], [])

    def test_maintenance_and_search_preserve_history_until_return(self):
        original = self.call(PATH)
        borrowed = self.call(PATH + "/loans", BORROW)
        self.assertEqual(borrowed["history"][:-1], original["history"])
        loan = borrowed["loan"]
        self.assertIn("已领用", self.denied(409, PATH + "/loans", dict(BORROW, version=2)))
        self.denied(409, PATH, dict(version=1, status="testing"), "PUT")
        edited = self.call(PATH, dict(version=2, status="retired", code="DEMO-Z",
                                      name="已修改（虚构）", lastCheckDate=None), "PUT")
        self.assertEqual(edited["loan"], loan)
        self.assertEqual(edited["history"][:-1], borrowed["history"])
        self.assertNotIn("movement", edited["history"][-1])
        result = self.call("tools?loanStatus=borrowed&status=retired&dueStatus=missing")
        self.assertEqual([row["id"] for row in result["items"]], [original["id"]])
        back = dict(action="return", version=3, loanId=loan["loanId"], note="  虚构归还  ")
        self.denied(409, PATH + "/loans", dict(back, version=2))
        self.denied(409, PATH + "/loans", dict(back, loanId="0" * 32))
        saved = self.call(PATH + "/loans", back)
        self.assertEqual(saved["history"][:-1], edited["history"])
        self.assertEqual(saved["loan"]["state"], "blocked")
        self.assertEqual(saved["status"], "retired")
        self.assertIsNone(saved["nextCheckDate"])
        self.assertIn("报废", self.denied(409, PATH + "/loans", dict(BORROW, version=4)))
        self.denied(409, PATH + "/loans", dict(back, version=4))
        returned, before = self.call("tool-loans?q=" + loan["loanId"])["items"]
        self.assertEqual((before["version"], before["code"], before["name"]), (2, "DEMO-02", original["name"]))
        self.assertEqual((returned["version"], returned["code"], returned["note"]), (4, "DEMO-Z", "虚构归还"))
        self.assertEqual(self.call("tool-loans?q=demo-02&action=borrow")["items"], [before])
        self.assertEqual(self.call("tool-loans?toolId=S1-T2&action=return")["items"], [returned])
        self.assertEqual(self.call("tool-loans?q=演示甲")["items"], [returned, before])
        self.assertEqual(self.call("tool-loans?toolId=S1-T1")["items"], [])

    def test_round_trips_require_the_current_loan_id_and_reject_forged_fields(self):
        path = PATH + "/loans"
        for change in (dict(version=True), dict(version=None), dict(loanId="fake"),
                       dict(borrower="  "), dict(borrower="虚" * 41), dict(note="虚" * 301),
                       dict(action="other"), dict(status="stored"), dict(stationId="S2"),
                       dict(nextCheckDate="2099-01-01"), dict(at=self.now.return_value)):
            self.denied(400, path, dict(BORROW, **change))
        for key in ("loan", "movement", "history"):
            self.denied(400, PATH, {"version": 1, key: {}, "name": "虚构更名"}, "PUT")
        first = self.call(path, BORROW)["loan"]["loanId"]
        back = dict(action="return", version=2, loanId=first)
        self.denied(400, path, dict(back, borrower="虚构乙"))
        self.assertEqual(self.call(path, back)["loan"]["state"], "ready")
        second = self.call(path, dict(BORROW, version=3, borrower="虚构乙"))["loan"]["loanId"]
        self.assertNotEqual(first, second)
        self.denied(409, path, dict(back, version=4))
        self.assertEqual(self.call(PATH)["loan"]["loanId"], second)
        self.assertEqual(len(self.call("tool-loans")["items"]), 3)
        for path in ("tool-loans?action=other", "tool-loans?toolId=", "tool-loans?q=%00",
                     "tool-loans?q=a&q=b", "tool-loans?stationId=S2", "tools?loanStatus=other"):
            self.denied(400, path)

    def test_import_receipt_remains_at_creation_version(self):
        text = self.call("imports/template")[2].replace("2026-05-31", "2028-01-31")
        preview = self.call("imports/preview", dict(csv=text))
        batch = self.call("imports/confirm", dict(csv=text, version=preview["version"]))
        path = "tools/" + batch["rows"][0]["toolId"] + "/loans"
        loan = self.call(path, BORROW)["loan"]
        saved = self.call(path, dict(version=2, action="return", loanId=loan["loanId"]))
        self.assertEqual(saved["version"], 3)
        self.assertEqual(batch["rows"][0]["version"], 1)
        self.assertEqual(self.call("imports/" + batch["id"]), batch)
        self.assertEqual(len(self.call("tool-loans?q=sample-01")["items"]), 2)

    def test_sqlite_backup_reopens_outstanding_loan_without_schema_or_history_changes(self):
        original = self.call(PATH)
        self.assertNotIn("movement", original["history"][0])
        borrowed = self.call(PATH + "/loans", BORROW)
        self.db.commit()
        with closing(sqlite3.connect(":memory:")) as copy:
            copy.row_factory = sqlite3.Row
            self.db.backup(copy)
            equipment.initialize(copy)
            self.assertEqual(self.call(PATH, db=copy), borrowed)
            self.assertEqual(self.call("tool-loans", db=copy), self.call("tool-loans"))
            self.assertEqual([r[0] for r in copy.execute("SELECT name FROM sqlite_master WHERE type='table'")],
                             ["equipment_records"])
            back = dict(action="return", version=2, loanId=borrowed["loan"]["loanId"])
            self.call(PATH + "/loans", back, db=copy)
            equipment.initialize(copy)
            self.assertEqual(self.call(PATH, db=copy)["history"][:-1], borrowed["history"])
            self.assertEqual(self.call(PATH), borrowed)
