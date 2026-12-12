"""使用内存库，覆盖演示角色、查询、统计、图文材料和写入边界。"""
import base64
import csv
import io
import json
import sqlite3
import unittest
import xml.etree.ElementTree as ET
from datetime import date, timedelta
from unittest.mock import patch

from domain import Problem
from modules import training


TODAY = date(2026, 11, 30)
RECORD = dict(date="2026-11-20", project="演示组（虚构）", title="安全分享会（虚构）",
              owner="讲师乙（虚构）", content="核对虚构培训档案", attendees=0, assessment="")
CERT = dict(personId="demo-07", person="学员甲（虚构）", department="运行部",
            project="演示组（虚构）", category="电工证", number="abc-42", reviewDate="2026-12-30")


class TrainingTests(unittest.TestCase):
    def setUp(self):
        clock = patch.object(training, "now", return_value=TODAY.isoformat() + "T09:00:00+08:00")
        self.now = clock.start()
        self.addCleanup(clock.stop)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        training.initialize(self.db)

    def call(self, path="", method="GET", body=None, role="operator", sid="S1", **filters):
        query = {key: value if isinstance(value, list) else [value] for key, value in filters.items()}
        result = training.handle(self.db, method, sid, path.split("/") if path else [], query, role, body or {})
        json.dumps(result, allow_nan=False)
        return result

    def rejects(self, code, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, code)

    def test_monthly_filter_and_empty(self):
        self.assertEqual(self.call(), self.call("records", month="2026-11"))
        for month in ("2026-10", "2026-11", "2026-12"):
            data = self.call("records", month=month)
            self.assertEqual([item["date"] for item in data["records"]],
                             [month + suffix for suffix in ("-26", "-18", "-06")])
            self.assertEqual(data["attendees"], 20)
        self.assertEqual(self.call(month="2027-02")["records"], [])
        self.assertEqual(len(self.call(project="一部", keyword="交接")["records"]), 1)
        self.assertEqual(self.call(project="二部")["records"], [])

    def test_initialize_respects_caller_transaction(self):
        self.db.rollback()
        self.db.execute("BEGIN")
        training.initialize(self.db)
        self.call("records", "POST", RECORD)
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(self.call()["records"], [])

    def test_reinitialize_preserves_seed_changes_and_dates(self):
        original = self.call("certificates/S1-C1")
        replacement = {key: original[key] for key in training.CERTIFICATE}
        replacement.update(number="DEMO-X", version=1)
        self.call("certificates/S1-C1", "PUT", replacement)
        self.call("records/S1-T1106", "PUT", dict(RECORD, version=1))
        self.now.return_value = "2027-01-01T00:00:01+08:00"
        training.initialize(self.db)
        training.initialize(self.db)
        entries = self.call("certificates")
        self.assertEqual(entries["summary"]["total"], 5)
        updated = self.call("certificates/S1-C1")
        self.assertEqual(updated["reviewDate"], original["reviewDate"])
        self.assertEqual(updated["status"], "expired")
        self.assertEqual(updated["number"], "DEMO-X")
        self.assertEqual(len(self.call()["records"]), 3)
        self.assertEqual(self.call("records/S1-T1106")["title"], RECORD["title"])

    def test_record_edit_moves_month_and_regenerates_assets(self):
        row = self.call("records", "POST", RECORD)
        path = "records/" + row["id"]
        self.assertEqual(row["status"], "planned")
        old = self.call(path)
        changed = self.call(path, "PUT", dict(RECORD, version=1, attendees=3, date="2026-12-01"))
        self.assertEqual(changed["status"], "held")
        self.assertEqual(self.call(keyword="分享会")["records"], [])
        self.assertEqual(self.call(keyword="分享会", month="2026-12")["records"], [changed])
        self.rejects(409, path, "PUT", dict(RECORD, version=1))
        self.call(path, "PUT", dict(RECORD, version=2, attendees=5, assessment="已完成（虚构）"))
        item = self.call(path, role="reviewer")
        self.assertEqual((item["version"], item["status"]), (3, "evaluated"))
        self.assertNotEqual(old["attachments"], item["attachments"])
        image, pdf = item["attachments"]
        self.assertEqual(image["mime"], "image/svg+xml")
        root = ET.fromstring(base64.b64decode(image["base64"], validate=True))
        self.assertIn("5 人次", "".join(root.itertext()))
        self.assertEqual(pdf["mime"], "application/pdf")
        content = base64.b64decode(pdf["base64"], validate=True)
        self.assertTrue(content.startswith(b"%PDF-") and content.endswith(b"%%EOF\n"))
        self.assertIn(RECORD["title"].encode("utf-16-be").hex().encode("ascii"), content)
        offset = int(content.split(b"startxref\n")[1].splitlines()[0])
        self.assertTrue(content[offset:].startswith(b"xref\n"))

    def test_bad_training_input(self):
        for bad in (dict(date="2026-02-29"), dict(title="  "), dict(owner=[]), dict(assessment="未签到"),
                    dict(content="文" * 2001), dict(attendees=True), dict(attendees=3.5), dict(attendees=-1),
                    dict(attendees=10000), dict(attachments=[]), dict(version=1), dict(project="\udfff")):
            self.rejects(400, "records", "POST", dict(RECORD, **bad))
        self.rejects(400, "records/S1-T1106", "PUT", dict(RECORD, version=True))
        self.assertEqual(len(self.call()["records"]), 3)

    def test_cert_review_thresholds(self):
        row = self.call("certificates", "POST", CERT)
        self.assertEqual(row["asOf"], str(TODAY))
        for days, status, urgent in ((31, "valid", False), (30, "due", False), (8, "due", False),
                                     (7, "due", True), (0, "due", True), (-1, "expired", False)):
            as_of = date.fromisoformat(row["reviewDate"]) - timedelta(days=days)
            result = self.call("certificates", asOf=str(as_of), person="demo-07", status=status)
            self.assertEqual(result["summary"]["total"], 1)
            item = result["certificates"][0]
            self.assertEqual((item["daysToReview"], item["urgent"]), (days, urgent))

    def test_distinct_people_and_group_totals(self):
        data = self.call("certificates")
        self.assertEqual(data["summary"], dict(total=5, people=4, valid=2, due=2, expired=1, urgent=1))
        self.assertEqual(len(data["byDepartment"]), 2)
        self.assertEqual(len(data["byCategory"]), 3)
        self.assertEqual(data["byPerson"][0]["total"], 2)
        for key in ("byDepartment", "byCategory", "byPerson"):
            for field in ("total", "valid", "due", "expired", "urgent"):
                self.assertEqual(sum(row[field] for row in data[key]), data["summary"][field])
        self.call("certificates", "POST", CERT)
        filtered = self.call("certificates", person="学员甲", department="运行部")
        self.assertEqual((filtered["summary"]["total"], filtered["summary"]["people"]), (3, 2))
        self.assertEqual(len(self.call("certificates", category="电工证")["certificates"]), 3)
        self.assertEqual(self.call("certificates", person="无匹配")["byCategory"], [])
        self.assertEqual(self.call("certificates", status="valid")["filters"], data["filters"] | {
            "project": sorted([CERT["project"], "示例一部（虚构）"])})

    def test_cert_edit_and_checks(self):
        row = self.call("certificates", "POST", CERT)
        path = "certificates/" + row["id"]
        self.assertEqual(row["number"], "ABC-42")
        self.rejects(400, "certificates", "POST", dict(CERT, number="AbC-42"))
        self.rejects(400, "certificates", "POST", dict(CERT, number="D-9", department="其他组"))
        for bad in (dict(person=" "), dict(category=None), dict(reviewDate="2026-11-31"), dict(number="A B"),
                    dict(status="valid"), dict(stationId="S2"), dict(personId="a"*61)):
            self.rejects(400, path, "PUT", dict(CERT, version=1, **bad))
        self.rejects(400, path, "PUT", CERT)
        changed = self.call(path, "PUT", dict(CERT, reviewDate="2028-02-29", version=1))
        self.assertEqual((changed["status"], changed["version"]), ("valid", 2))
        self.rejects(409, path, "PUT", dict(CERT, version=1))
        self.assertEqual(self.call(path), changed)

    def test_export_reuses_exact_filter_and_quotes_text(self):
        self.call("certificates", "POST", dict(CERT, person='=示意,"学员"', department="@组"))
        query = dict(category="电工证", status="due", reviewFrom="2026-12-30", reviewTo="2026-12-30",
                     department="@组", project=CERT["project"], person="学员")
        data = self.call("certificates", **query)
        name, mime, text = self.call("certificates/export", role="manager", **query)
        self.assertTrue(name.endswith(".csv") and text.startswith("\ufeff"))
        self.assertEqual(mime, "text/csv")
        header, row = list(csv.reader(io.StringIO(text)))
        self.assertEqual(len(header), len(row))
        self.assertEqual(row[2:4], ["'=示意,\"学员\"", "'@组"])
        self.assertEqual(row[6], data["certificates"][0]["number"])
        self.assertEqual(row[-3:], ["30", "即将到期", "否"])
        self.assertEqual(len(self.call("certificates/export", person="空结果")[2].splitlines()), 1)

    def test_permissions_and_isolation(self):
        for role in ("reviewer", "manager"):
            for kind, payload, ident in (("records", RECORD, "S1-T1106"), ("certificates", CERT, "S1-C1")):
                self.rejects(403, kind, "POST", payload, role=role)
                self.rejects(403, kind + "/" + ident, "PUT", dict(payload, version=1), role=role)
        for role in ("operator", "reviewer"):
            self.rejects(403, "certificates/export", sid="S2", role=role)
            self.rejects(403, "records", sid="S2", role=role)
        self.rejects(403, role="unknown")
        self.rejects(404, "records/S2-T1106", role="manager")
        self.rejects(404, "certificates/S2-C1", "PUT", dict(CERT, version=1))
        self.rejects(404, "certificates/S1-C1", role="manager", sid="S2")
        self.assertEqual(self.call("records/S2-T1106", role="manager", sid="S2")["stationId"], "S2")
        self.assertNotIn("DEMO-S1", self.call("certificates/export", role="manager", sid="S2")[2])

    def test_invalid_queries_and_routes(self):
        for value in ("2026-1", "2026-13", "", ["2026-11", "2026-12"]):
            self.rejects(400, "records", month=value)
        for params in (dict(asOf="2026-02-29"), dict(status=[]), dict(status="soon"), dict(person=" "),
                       dict(reviewFrom="2026-12-02", reviewTo="2026-12-01"), dict(extra="a")):
            self.rejects(400, "certificates", **params)
            self.rejects(400, "certificates/export", **params)
        for path in ("other", "certificates/unknown", "records/invalid/materials"):
            self.rejects(404, path)


if __name__ == "__main__":
    unittest.main()
