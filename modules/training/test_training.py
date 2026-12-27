"""使用隔离库，覆盖演示角色、查询、统计、图文材料和写入边界。"""
import base64
import csv
import io
import json
import unittest
import xml.etree.ElementTree as ET
from datetime import date, timedelta
from unittest.mock import patch

import testkit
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
        self.db = testkit.module_db(self)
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

    def test_training_pdf_round_trip(self):
        record = self.call("records", month="2026-11")["records"][0]
        path = "records/" + record["id"]
        detail = self.call(path + "/originals")
        pdf = detail["attachments"][1]["base64"]
        saved = self.call(path + "/pdfs", "POST", dict(version=detail["version"], name="虚构培训资料.pdf",
                                                       dataUrl=training.pdfs.PREFIX + pdf))
        current = self.call(path + "/originals")
        self.assertEqual(current["version"], detail["version"] + 1)
        self.assertEqual(current["pdfs"], saved["pdfs"])
        key = current["pdfs"][0]["id"]
        result = training.handle(self.db, "GET", "S1", [*path.split("/"), "pdfs", key], {}, "operator", {})
        self.assertEqual(result[1:], ("application/pdf", base64.b64decode(pdf)))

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

    def test_exact_project_and_legacy_search_count_only_the_matching_rows(self):
        month = "2024-02"
        project = "虚构甲部"
        body = dict(RECORD, date=month + "-26", project=project, attendees=3)
        attended = self.call("records", "POST", body)
        planned = self.call("records", "POST", dict(body, date=month + "-29", attendees=0, title="虚构待签到"))
        self.call("records", "POST", dict(body, project=project + "二组", attendees=5))
        self.call("records", "POST", dict(body, date="2024-03-01", project="虚构其他部"))
        exact = self.call("records", month=month, projectExact="  " + project + "  ")
        self.assertEqual(exact["records"], [planned, attended])
        self.assertEqual(exact["attendees"], 3)
        self.assertEqual(exact["projects"], [project, project + "二组"])
        self.assertEqual(self.call(month=month, projectExact=project), exact)
        self.assertEqual(self.call(month=month, project=project)["attendees"], 8)
        self.assertEqual(self.call(month=month, projectExact=project, keyword="分享会")["records"], [attended])
        self.assertEqual(self.call(month=month, project=project, keyword="分享会")["attendees"], 8)
        empty = self.call(month=month, projectExact="虚构甲")
        self.assertEqual((empty["records"], empty["attendees"], empty["projects"]), ([], 0, exact["projects"]))
        self.assertEqual(self.call(month=month, sid="S2", role="manager")["projects"], [])
        for filters in (dict(projectExact=" "), dict(projectExact="甲" * 61),
                        dict(projectExact=[project, project]), dict(project=project, projectExact=project)):
            self.rejects(400, "records", month=month, **filters)

    def test_exact_match_preserves_case_and_literal_symbols(self):
        name = "虚构A部_%"
        self.call("records", "POST", dict(RECORD, project=name, attendees=2))
        self.call("records", "POST", dict(RECORD, project=name.lower(), attendees=4))
        self.assertEqual(self.call(projectExact=name)["attendees"], 2)
        self.assertEqual(self.call(project=name)["attendees"], 6)
        self.assertEqual(self.call(projectExact="虚构A部")["records"], [])

    def test_training_date_range_and_independent_text_conditions(self):
        fields = dict(RECORD, title="虚构同名培训", owner="虚构讲师", project="虚构甲部")
        for day in ("2024-02-28", "2024-03-02"):
            self.call("records", "POST", dict(fields, date=day, attendees=9))
        first = self.call("records", "POST", dict(fields, date="2024-02-29", content="虚构A卷", attendees=2))
        last = self.call("records", "POST", dict(fields, date="2024-03-01", content="虚构B卷", attendees=3))
        period = dict(dateFrom=first["date"], dateTo=last["date"])
        result = self.call("records", **period)
        self.assertEqual((result["month"], result["dateFrom"], result["dateTo"]),
                         (None, first["date"], last["date"]))
        self.assertEqual((result["records"], result["attendees"]), ([last, first], 5))
        self.assertEqual(self.call(**period), result)
        self.assertEqual(self.call(**period, title="同名", content="a卷", keyword="讲师")["records"], [first])
        self.assertEqual(self.call(**period, title="B卷")["records"], [])
        self.assertEqual(self.call(**period, content="同名")["records"], [])
        self.assertEqual(self.call(**period, keyword="B卷")["records"], [last])
        self.assertEqual(self.call(month="2024-02", title="同名", content="卷")["records"], [first])
        self.assertEqual(self.call(dateFrom=last["date"], dateTo=last["date"])["records"], [last])
        self.assertEqual(self.call(dateTo=first["date"], content="卷")["records"], [first])
        self.assertEqual(self.call(dateFrom=last["date"], title="同名", content="卷")["records"], [last])
        self.assertEqual(self.call(**period, role="manager", sid="S2")["projects"], [])

    def test_training_period_validation_and_year_boundary(self):
        period = dict(dateFrom="2026-12-26", dateTo="2027-01-01")
        january = self.call("records", "POST", dict(RECORD, date=period["dateTo"], attendees=4))
        rows = self.call(**period)["records"]
        self.assertEqual([r["id"] for r in rows], [january["id"], "S1-T1226"])
        for bad in (dict(month="2026-12", **period), dict(dateFrom="2027-02-29"),
                    dict(dateTo="2026-11-31"), dict(dateFrom=""), dict(dateTo=["2026-12-26"] * 2),
                    dict(dateFrom="2024-03-01", dateTo="2024-02-29"), dict(title=" "),
                    dict(content="字" * 101), dict(content=["甲", "乙"])):
            with self.subTest(bad=bad):
                self.rejects(400, "records", **bad)

    def test_title_candidates_follow_period_and_project_only(self):
        title = "虚构A组_% & 交流"
        base = dict(RECORD, date="2024-02-29", project="虚构甲部", title=title, attendees=3)
        first = self.call("records", "POST", base)
        self.call("records", "POST", dict(base, title=title.lower(), attendees=4))
        self.call("records", "POST", dict(base, title=title + "续篇", attendees=5))
        self.call("records", "POST", dict(base, title="虚构外组", project="虚构甲部二组"))
        self.call("records", "POST", dict(base, date="2024-03-01", title="虚构下期"))
        scope = dict(month="2024-02", projectExact=base["project"])
        titles = sorted([title, title.lower(), title + "续篇"])
        result = self.call(**scope, titleExact=" " + title + " ")
        self.assertEqual((result["titles"], result["records"], result["attendees"]), (titles, [first], 3))
        self.assertEqual(result["projects"], ["虚构甲部", "虚构甲部二组"])
        self.assertEqual(self.call("records", **scope, titleExact=title), result)
        self.assertEqual(self.call(**scope, title=title)["attendees"], 12)
        self.assertEqual(self.call(month="2024-02", project="虚构甲部")["titles"], sorted(titles + ["虚构外组"]))
        self.assertEqual(self.call(month="2024-03")["titles"], ["虚构下期"])
        for filters in (dict(titleExact="虚构甲部"), dict(titleExact=title, title="续篇"),
                        dict(content="虚构空内容"), dict(keyword="虚构空关键词")):
            empty = self.call(**scope, **filters)
            self.assertEqual((empty["titles"], empty["records"], empty["attendees"]), (titles, [], 0))
        self.assertEqual(self.call(month="2024-02", projectExact="虚构甲")["titles"], [])
        self.assertEqual(self.call(**scope, role="manager", sid="S2")["titles"], [])
        for value in (" ", "甲" * 101, [title, title]):
            for path in ("records", "records/export"):
                self.rejects(400, path, **scope, titleExact=value)

    def test_training_export_checks_filters_versions_and_safe_text(self):
        body = dict(RECORD, title="=虚构练习", project="+虚构小组", owner="@虚构讲师",
                    content='-虚构第一行,\n"第二行"', attendees=5, assessment="＝虚构评价")
        item = self.call("records", "POST", body)
        query = dict(month="2026-11", titleExact=item["title"])
        key = self.call(**query)["snapshot"]
        name, mime, text = self.call("records/export", snapshot=key, **query)
        self.assertEqual((name, mime, text[0]), ("S1-training-2026-11.csv", "text/csv", "\ufeff"))
        header, row = list(csv.reader(io.StringIO(text[1:])))
        self.assertEqual(len(header), len(row))
        self.assertEqual(row[2:6], ["'" + body[k] for k in ("title", "content", "project", "owner")])
        self.assertEqual(row[6:], ["5", "已评估", "'" + body["assessment"], item["id"], "1", item["updatedAt"]])
        self.assertEqual(len(self.call("records/export", month="2024-03")[2].splitlines()), 1)
        self.rejects(409, "records/export", snapshot=key, title="练习", **query)
        self.rejects(409, "records/export", sid="S2", role="manager", snapshot=key, **query)
        self.rejects(400, "records/export", snapshot=[key, key], **query)
        self.call("records", "POST", RECORD)
        self.assertEqual(self.call("records/export", snapshot=key, **query)[2], text)
        self.call("records", "POST", body)
        self.rejects(409, "records/export", snapshot=key, **query)

    def test_initialize_respects_caller_transaction(self):
        self.db.rollback()
        self.db.begin_write()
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

    def test_download_and_page_text_share_all_content(self):
        record = dict(RECORD, attendees=6, content="虚构记录" * 500, assessment="示例" * 250)
        item = self.call("records", "POST", record)
        attachment = self.call("records/" + item["id"])["attachments"][1]
        pages = attachment["pages"]
        self.assertGreater(len(pages), 2)
        self.assertEqual(len(pages), attachment["pageCount"])
        pdf = base64.b64decode(attachment["base64"], validate=True)
        self.assertEqual(pdf.count(b"/Type /Page "), len(pages))
        for i, page in enumerate(pages, 1):
            self.assertEqual(page["page"], i)
            data = base64.b64decode(page["pdfBase64"], validate=True)
            self.assertEqual(data.count(b"/Type /Page "), 1)
            self.assertIn(data.split(b"stream\n", 1)[1].split(b"endstream")[0], pdf)
            self.assertIn(f"{i} / {len(pages)}".encode("ascii").hex().encode("ascii"), data)
            self.assertLessEqual(len(page["fields"]), 4)
            for _, value in page["fields"]:
                self.assertLessEqual(len(value), 23)
        for field, key in (("培训内容", "content"), ("效果评估", "assessment")):
            restored = "".join(v for sheet in pages for k, v in sheet["fields"] if k.startswith(field))
            self.assertEqual(restored, record[key])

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

    def test_past_review_range_uses_current_ledger_not_earlier_versions(self):
        period = dict(project=CERT["project"], reviewFrom="2024-02-01", reviewTo="2024-02-29")
        first = self.call("certificates", "POST", dict(CERT, reviewDate="2024-02-29"))
        second = self.call("certificates", "POST", dict(CERT, number="old-2", reviewDate="2024-02-01"))
        current = self.call("certificates", **period)
        self.assertEqual((current["summary"]["people"], current["summary"]["expired"]), (1, 2))
        period["asOf"] = "2024-02-29"
        past = self.call("certificates", **period)
        self.assertEqual((past["summary"]["due"], past["summary"]["expired"]), (1, 1))
        path = "certificates/" + first["id"]
        self.call(path, "PUT", dict(CERT, version=1, reviewDate="2025-02-28"))
        self.rejects(409, "certificates", **period, snapshot=past["snapshot"])
        self.assertEqual(self.call("certificates", **period)["summary"]["total"], 1)
        self.call("certificates/" + second["id"] + "/void", "POST",
                  dict(version=1, confirm=True, reason="虚构重复记录"))
        self.assertEqual(self.call("certificates", **period)["certificates"], [])
        self.assertEqual(self.call(path + "/history")[-1]["fields"]["reviewDate"], "2024-02-29")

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

    def test_group_scope_distinguishes_equal_totals_and_quotes_names(self):
        projects = ['=虚构,"甲"』、部门『乙', "虚构乙部"]
        files = []
        for i, project in enumerate(projects):
            self.call("certificates", "POST", dict(CERT, project=project, personId=f"demo-{i}",
                                                    number=f"abc-{i}", reviewDate="2026-12-07"))
        for i, project in enumerate(projects):
            filters = dict(project=project, department="运行部", category="电工证", status="due",
                           urgent="1", reviewFrom="2026-12-07", reviewTo="2026-12-07",
                           person="学员甲", personId=f"DEMO-{i}", groupBy="category")
            old = self.call("certificates/export", **filters)
            new = self.call("certificates/export", includeScope="1", **filters)
            self.assertEqual(new[:2], old[:2])
            header, row, total = csv.reader(io.StringIO(new[2]))
            name = ['=虚构,"甲"』』、部门『『乙', "虚构乙部"][i]
            scope = (f"项目部『{name}』、部门『运行部』、证件类别『电工证』、复审状态『即将到期』、7天内复审、"
                     "复审日自 2026-12-07 至 2026-12-07、人员关键词已筛选、人员编号已筛选")
            self.assertEqual([header[3], row[3], total[3]], ["筛选范围", scope, scope])
            self.assertEqual(total[-7:], ["100%", "1", "1", "0", "1", "1", "0"])
            for value in (filters["person"], filters["personId"], f"ABC-{i}"):
                self.assertNotIn(value, new[2])
            files.append((old, new))
        self.assertEqual(files[0][0], files[1][0])
        self.assertNotEqual(files[0][1], files[1][1])

    def test_group_scope_optional_filters_and_empty_result(self):
        for filters, scope in (({}, "本站全部在册"), (dict(reviewFrom="2026-11-30"), "复审日自 2026-11-30"),
                               (dict(reviewTo="2026-11-30"), "复审日至 2026-11-30"),
                               (dict(status="expired"), "复审状态『已过期』")):
            text = self.call("certificates/export", groupBy="department", includeScope="1", **filters)[2]
            header, *rows = csv.reader(io.StringIO(text))
            self.assertEqual(header[3], "筛选范围")
            self.assertEqual({tuple(row[:2] + row[3:4]) for row in rows}, {("S1", "2026-11-30", scope)})
        for group in training.GROUPS:
            text = self.call("certificates/export", groupBy=group, includeScope="1", person="空结果")[2]
            header, = csv.reader(io.StringIO(text))
            self.assertEqual(len(header), 14 if group == "person" else 11)
            self.assertEqual(header[-8], "筛选范围")

    def test_group_drills_and_exports(self):
        self.call("certificates", "POST", CERT)
        self.call("certificates", "POST", dict(CERT, personId="demo-071", number="xyz-41", category="=虚构类别"))
        exact = self.call("certificates", personId="DEMO-07")
        self.assertEqual([c["number"] for c in exact["certificates"]], ["ABC-42"])
        self.assertEqual(self.call("certificates", person="DEMO-07")["summary"]["total"], 2)
        ledger = self.call("certificates", department="运行部")
        base = dict(asOf=ledger["asOf"], department="运行部", snapshot=ledger["snapshot"])
        for group, key in (("category", "category"), ("department", "department"), ("person", "personId")):
            export = self.call("certificates/export", groupBy=group, **base)
            header, *rows, total = list(csv.reader(io.StringIO(export[2])))
            groups = ledger["by" + group.title()]
            self.assertEqual(len(rows), len(groups))
            self.assertEqual(total[2], "合计")
            self.assertEqual(total[-6:-4], ["4", "5"])
            self.assertEqual(len(header), len(total))
            for entry, row in zip(groups, rows):
                expected = [entry[name] for name in ("people", "total", "valid", "due", "urgent", "expired")]
                self.assertEqual(list(map(int, row[-6:])), expected)
                self.assertEqual(row[2], training._safe(entry[key]))
                for metric in ("total", "valid", "due", "urgent", "expired"):
                    params = dict(base, **{key: entry[key]})
                    if metric == "urgent":
                        params["urgent"] = "1"
                    elif metric != "total":
                        params["status"] = metric
                    items = self.call("certificates", **params)["certificates"]
                    self.assertEqual(len(items), entry[metric])
                    csv_file = self.call("certificates/export", **params)[2]
                    lines = list(csv.reader(io.StringIO(csv_file)))
                    self.assertEqual([r[6] for r in lines[1:]], [c["number"] for c in items])
        self.assertIn("'=虚构类别", self.call("certificates/export", groupBy="category")[2])
        self.assertEqual(len(self.call("certificates/export", groupBy="person", person="空结果")[2].splitlines()), 1)
        self.rejects(400, "certificates/export", groupBy="other")
        self.rejects(400, "certificates", urgent="false")

    def test_void_preserves_original_and_training(self):
        training_before = self.call("records/S1-T1106")
        original = self.call("certificates")
        path = "certificates/S1-C1"
        prior = self.call(path)
        fields = {k: prior[k] for k in training.CERTIFICATE}
        changed = self.call(path, "PUT", dict(fields, version=1, reviewDate="2027-02-28"))
        params = dict(version=changed["version"], confirm=True, reason="虚构资料重复")
        voided = self.call(path + "/void", "POST", params)
        self.assertEqual((voided["version"], voided["status"]), (3, "voided"))
        training.initialize(self.db)
        self.assertEqual(self.call(path), voided)
        self.assertEqual(self.call("records/S1-T1106"), training_before)
        history = self.call(path + "/history", role="reviewer")
        self.assertEqual([e["action"] for e in history], ["void", "update", "baseline"])
        self.assertEqual(history[-1]["fields"], fields)
        self.assertEqual(history[0]["fields"]["reviewDate"], changed["reviewDate"])
        self.assertEqual(history[0]["reason"], params["reason"])
        self.assertIsNone(history[-1]["role"])
        self.assertEqual(self.call("certificates/voided"), history[:1])
        self.assertEqual(self.call("certificates/voided", sid="S2", role="manager"), [])
        summary = self.call("certificates")["summary"]
        self.assertEqual((summary["people"], summary["total"]), (4, 4))
        self.assertNotIn(prior["number"], self.call("certificates/export")[2])
        for tail in ("certificates", "certificates/export"):
            self.rejects(409, tail, snapshot=original["snapshot"])
        self.rejects(409, "certificates/export", groupBy="department", snapshot=original["snapshot"])
        self.rejects(409, path, "PUT", dict(fields, version=3))
        self.rejects(409, path + "/void", "POST", dict(params, version=3))
        self.rejects(400, "certificates", "POST", fields)

    def test_void_requires_permission_confirmation_and_latest_version(self):
        row = self.call("certificates", "POST", CERT)
        path = "certificates/" + row["id"]
        params = dict(version=1, confirm=True, reason="虚构录入错误")
        for bad in (dict(confirm=False), dict(confirm=1), dict(confirm="yes"), dict(version=True),
                    dict(reason=" "), dict(reason="文"*241), dict(other=True)):
            self.rejects(400, path + "/void", "POST", dict(params, **bad))
        self.rejects(409, path + "/void", "POST", dict(params, version=2))
        self.rejects(404, "certificates/S2-C1/void", "POST", params)
        self.rejects(404, path + "/history", role="manager", sid="S2")
        for role in ("manager", "reviewer"):
            self.rejects(403, path + "/void", "POST", params, role=role)
        self.assertEqual(self.call(path), row)
        self.assertEqual([e["action"] for e in self.call(path + "/history")], ["create"])
        self.assertEqual(self.call("certificates/voided"), [])

    def test_legacy_database_and_rollback(self):
        testkit.drop_table(self.db, "training_certificate_history")
        self.db.execute("UPDATE training_certificates SET version=5 WHERE id='S1-C1'")
        self.db.commit()
        training.initialize(self.db)
        path = "certificates/S1-C1"
        self.assertEqual(self.call(path + "/history")[0]["version"], 5)
        self.call(path + "/void", "POST", dict(version=5, confirm=True, reason="虚构复核"))
        self.assertEqual(len(self.call("certificates/voided")), 1)
        self.db.rollback()
        self.assertEqual(self.call(path)["version"], 5)
        self.assertEqual(self.call("certificates/voided"), [])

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
