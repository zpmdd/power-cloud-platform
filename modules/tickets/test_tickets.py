"""站内查询、附件关联及 PDF 导出回归。"""
import base64
import csv
import io
import json
import re
import sqlite3
import unittest
from urllib.parse import parse_qs, urlencode

from domain import Problem
from modules import tickets
from modules.tickets.pdf import render_pdf


class TicketTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("BEGIN")
        tickets.initialize(self.db)

    def request(self, tail=(), query="", role="operator", sid="S1", method="GET"):
        result = tickets.handle(self.db, method, sid, list(tail),
                                parse_qs(query, keep_blank_values=True), role, {})
        if not isinstance(result, tuple):
            json.dumps(result)
        return result

    def rejects(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as raised:
            self.request(*args, **kwargs)
        self.assertEqual(raised.exception.status, status)

    def test_initialize_is_repeatable_and_joins_caller_transaction(self):
        before = self.request()
        tickets.initialize(self.db)
        self.assertEqual(self.request(), before)
        self.db.rollback()
        self.assertEqual(list(self.db.execute("SELECT name FROM sqlite_master")), [])

    def test_month_type_and_literal_keyword_filters(self):
        for month in ("2026-10", "2026-11", "2026-12"):
            items = self.request(query="month=" + month)
            dates = [item["archivedOn"] for item in items]
            self.assertEqual(dates, sorted(dates, reverse=True))
            self.assertTrue(all(day.startswith(month) for day in dates))
            self.assertEqual({item["type"] for item in items}, {"work", "operation"})
            for item in items:
                self.assertEqual(item["stationId"], "S1")
                self.assertIn("虚构", item["title"])
                query = "month=" + month + "&type=" + item["type"]
                self.assertEqual(self.request(query=query + "&q=" + item["id"].lower()), [item])
                self.assertEqual(self.request(query=query + "&q=" + item["title"]), [item])
        self.assertEqual(self.request(), self.request(query="month=2026-11"))
        self.assertEqual(self.request(query="month=2027-11"), [])
        self.assertEqual(self.request(query="type=operation&q=图册"), [])
        self.assertEqual(self.request(query="q=%25"), [])

    def test_filters_reject_invalid_values(self):
        for query in ("month=2026-00", "month=2026-13", "month=2026-1", "month=",
                      "type=other", "type=work&type=operation", "q=+", "q=" + "字" * 61,
                      "stationId=S2", "number=+", "number=" + "a" * 61, "number=x&number=y",
                      "status=unknown", "status=archived&status=voided", "endDate=2026-02-29",
                      "startDate=20261015", "startDate=2026-11-26&endDate=2026-11-25",
                      "startDate=2026-10-01&month=2026-12", "endDate=2026-11-31"):
            with self.subTest(query=query):
                self.rejects(400, query=query)
                self.rejects(400, ["export"], query=query)
        self.rejects(400, [self.request()[0]["id"]], query="type=work")

    def test_date_range_number_and_status(self):
        cross_month = "startDate=2026-10-26&endDate=2026-11-12"
        items = self.request(query=cross_month)
        self.assertEqual([item["archivedOn"] for item in items],
                         ["2026-11-12", "2026-11-05", "2026-10-26"])
        self.assertEqual(self.request(query="startDate=2026-10-26&endDate=2026-10-26"), items[2:])
        self.assertEqual(self.request(query="startDate=2026-12-26"), self.request(query="month=2026-12")[:1])
        self.assertEqual(self.request(query="endDate=2026-10-05"), self.request(query="month=2026-10")[-1:])
        self.assertEqual(self.request(query="startDate=2028-02-29"), [])
        self.assertEqual(self.request(query=cross_month + "&status=archived"), items[2:])
        self.assertEqual(self.request(query=cross_month + "&status=voided&type=work"), items[1:2])
        self.assertEqual(self.request(query="number=s1-w-20261026"), items[2:])
        self.assertEqual(self.request(query="number=S1-W-20261026&month=2026-11"), [])
        self.assertEqual(self.request(query="number=图册"), [])
        self.assertEqual(self.request(query="number=%25"), [])
        self.assertEqual(self.request(query="number=S2-"), [])
        self.assertEqual(len(self.request(query="number=s1-w&status=voided&q=图册")), 3)

    def test_archived_between_keeps_voided_and_cross_month_completions(self):
        suffixes = ("-W-20261126", "-O-20261118", "-O-20261112", "-W-20261105")
        for sid, completed_at in (("S1", "2026-10-31T17:30:00+08:00"), ("S2", "2026-11-01T00:00:00+08:00")):
            with self.subTest(sid=sid):
                rows = tickets.archived_between(self.db, sid, "2026-11-05", "2026-11-26")
                query = "startDate=2026-11-05&endDate=2026-11-26"
                self.assertEqual(rows, self.request(query=query, sid=sid, role="manager"))
                self.assertEqual([r["id"] for r in rows], [sid + suffix for suffix in suffixes])
                self.assertEqual([r["status"] for r in rows], ["archived", "archived", "voided", "voided"])
                self.assertTrue(all(r["project"] and r["stationId"] == sid for r in rows))
                self.assertEqual([r["completedAt"] for r in rows[1:]], [completed_at, None, None])

        week = tickets.archived_between(self.db, "S1", "2026-11-30", "2026-12-06")
        self.assertEqual([(r["id"], r["completedAt"]) for r in week], [("S1-W-20261205", None)])
        completed = self.request(query="completedFrom=2026-11-30&completedTo=2026-12-06")
        self.assertEqual(completed, tickets.archived_between(self.db, "S1", "2026-12-18", "2026-12-18"))
        self.assertEqual([r["id"] for r in completed], ["S1-O-20261218"])
        self.assertEqual(tickets.archived_between(self.db, "S1", "2026-11-30", "2026-11-30"), [])
        self.assertEqual(tickets.archived_between(self.db, "S3", "2026-11-01", "2026-11-30"), [])

    def test_archived_between_preserves_legacy_rows_and_caller_transaction(self):
        # 另一站同编号同内容，以及本站同编号不同内容，都没有相应的样例登记。
        self.db.execute("INSERT INTO tickets_archive SELECT 'S2',id,type,title,archivedOn "
                        "FROM tickets_archive WHERE stationId='S1' AND id IN ('S1-W-20261105','S1-O-20261118')")
        self.db.execute("UPDATE tickets_archive SET title='历史目录（虚构）' "
                        "WHERE stationId='S2' AND id='S2-W-20261105'")
        self.db.execute("INSERT INTO tickets_archive VALUES ('S2','OLD','work','历史资料（虚构）','2026-11-05')")
        before = self.db.total_changes
        self.db.row_factory = None
        self.db.execute("PRAGMA query_only=ON")
        day = "2026-11-05"
        rows = tickets.archived_between(self.db, "S2", day, day)
        self.assertEqual([r["id"] for r in rows], ["OLD", "S1-W-20261105", "S2-W-20261105"])
        for row in rows:
            self.assertEqual((row["stationId"], row["status"], row["project"], row["completedAt"]),
                             ("S2", "archived", None, None))
        original, = tickets.archived_between(self.db, "S1", day, day)
        self.assertEqual(original["status"], "voided")
        self.assertIsNotNone(original["project"])
        copied, local = tickets.archived_between(self.db, "S2", "2026-11-18", "2026-11-18")
        self.assertEqual((copied["id"], copied["completedAt"], copied["project"]), ("S1-O-20261118", None, None))
        self.assertEqual(local["completedAt"], "2026-11-01T00:00:00+08:00")
        self.assertIsNone(self.db.row_factory)
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(self.db.total_changes, before)

    def test_projects_match_only_known_station_archives(self):
        options = ["filters", "projects"]
        first = self.request(options, role="reviewer")
        second = self.request(options, role="manager", sid="S2")
        self.assertEqual(len(first), 2)
        self.assertEqual(len(second), 2)
        self.assertFalse(set(first) & set(second))
        self.rejects(403, options, sid="S2")
        self.rejects(403, options, method="POST")
        self.rejects(400, options, query="month=2026-11")
        self.assertEqual(self.request(query=urlencode(dict(project=second[0]))), [])
        self.assertEqual(self.request(query="project=示例"), [])
        for sid, choices in (("S1", first), ("S2", second)):
            for project in choices:
                rows = self.request(query=urlencode(dict(project=project)), sid=sid, role="manager")
                self.assertEqual(len(rows), 6)
                self.assertEqual({row["project"] for row in rows}, {project})
                for row in rows:
                    self.assertEqual(row["stationId"], sid)
                    if row["status"] == "voided":
                        self.assertIsNone(row["completedAt"])
                    else:
                        self.assertTrue(row["completedAt"].endswith("+08:00"))
                        self.assertLessEqual(row["completedAt"][:10], row["archivedOn"])

    def test_completed_time_includes_full_day_minute_or_exact_second(self):
        def ids(**query):
            return [item["id"] for item in self.request(query=urlencode(query))]

        period = dict(completedFrom="2026-11-01", completedTo="2026-11-30")
        self.assertEqual(ids(**period), ["S1-O-20261218", "S1-W-20261126"])
        self.assertEqual(ids(**period, month="2026-11"), ["S1-W-20261126"])
        self.assertEqual(ids(**period, startDate="2026-12-01", type="operation"), ["S1-O-20261218"])
        self.assertEqual(ids(**period, endDate="2026-11-18"), [])
        self.assertEqual(ids(**period, status="voided"), [])
        project = self.request(["S1-O-20261118"])["project"]
        self.assertEqual(ids(**period, project=project, status="archived", q="展示"), ["S1-O-20261218"])
        self.assertEqual(ids(completedTo="2026-10-15"), ["S1-O-20261018"])
        self.assertEqual(ids(completedFrom="2026-12-01"), ["S1-W-20261226"])
        self.assertEqual(ids(completedTo="2026-10-31", month="2026-11"), ["S1-O-20261118"])
        self.assertEqual(ids(completedFrom="2026-11-30T23:59", completedTo="2026-11-30T23:59"),
                         ["S1-O-20261218"])
        moment = "2026-11-24T14:35:20+08:00"
        self.assertEqual(ids(completedFrom=moment, completedTo=moment), ["S1-W-20261126"])
        self.assertEqual(ids(completedFrom="2026-11-24T14:35:21", completedTo="2026-11-24"), [])
        self.assertEqual(ids(completedTo="2026-11-24T14:35:19", number="s1-w-20261126"), [])
        self.assertEqual(ids(completedFrom="2028-02-29"), [])
        midnight = self.request(query="completedFrom=2026-11-01&completedTo=2026-11-01",
                                sid="S2", role="manager")
        self.assertEqual([r["completedAt"] for r in midnight], ["2026-11-01T00:00:00+08:00"])

    def test_extra_filter_and_export_validation(self):
        for query in ("project=", "project=甲&project=乙", "project=" + "虚" * 81,
                      "completedFrom=2026-11-24T14:36&completedTo=2026-11-24T14:35",
                      "completedTo=2026-11-24T14:30Z", "completedFrom=2026-11-24T14:30%2B09:00",
                      "completedFrom=2026-11-24T24:00", "completedFrom=2026-02-29",
                      "completedTo=2026-11", "completedTo=", "completedFrom=20261124",
                      "completedFrom=2026-11-01&completedFrom=2026-11-02"):
            with self.subTest(query=query):
                self.rejects(400, query=query)
                self.rejects(400, ["export"], query=query)
        self.rejects(400, query="includeDetails=1")
        self.rejects(400, ["export"], query="includeDetails=0&includeDetails=1")
        self.rejects(400, ["export"], query="includeDetails=yes")
        self.rejects(403, ["export"], sid="S2", query="includeDetails=1")

    def test_extended_csv_preserves_original_columns_and_order(self):
        for query in ("month=2026-11", "completedFrom=2026-11-01&completedTo=2026-11-30",
                      "project=示例一部（虚构）&type=operation", "completedFrom=2030-01-01"):
            items = self.request(query=query)
            original = self.request(["export"], query)
            self.assertEqual(self.request(["export"], query + "&includeDetails=0"), original)
            _, _, extended = self.request(["export"], query + "&includeDetails=1")
            old = list(csv.reader(io.StringIO(original[2][1:])))
            new = list(csv.reader(io.StringIO(extended[1:])))
            self.assertEqual([row[:8] for row in new], old)
            self.assertEqual(new[0][8:], ["项目部", "完成时间（东八区）"])
            self.assertEqual([row[8:] for row in new[1:]],
                             [[item["project"], item["completedAt"] or "未记录"] for item in items])

    def test_historical_archives_never_infer_completion_or_project(self):
        # 即使编号及归档日期与样例相同，也不能把预置登记贴到其他内容上。
        self.db.execute("UPDATE tickets_archive SET title='另一份旧档案（虚构）' WHERE id='S1-W-20261126'")
        self.db.execute("INSERT INTO tickets_archive VALUES ('S1','OLD-01','work','旧样例（虚构）','2026-11-24')")
        tickets.initialize(self.db)
        for tid in ("OLD-01", "S1-W-20261126"):
            detail = self.request([tid])
            self.assertIsNone(detail["project"])
            self.assertIsNone(detail["completedAt"])
            query = "number=" + tid
            self.assertEqual(self.request(query=query)[0]["archivedOn"], detail["archivedOn"])
            for condition in ("completedFrom=2026-01-01", "completedTo=2026-12-31",
                              "project=示例一站综合项目部（虚构）"):
                self.assertEqual(self.request(query=query + "&" + condition), [])
            _, _, text = self.request(["export"], query + "&includeDetails=1")
            _, row = csv.reader(io.StringIO(text[1:]))
            self.assertEqual(row[8:], ["未记录", "未记录"])
        self.db.execute("DELETE FROM tickets_archive WHERE stationId='S1' AND id<>'OLD-01'")
        self.assertEqual(self.request(["filters", "projects"]), [])

    def test_exports_match_list_and_detail_including_voided_tickets(self):
        for sid, role in (("S1", "operator"), ("S1", "reviewer"), ("S2", "manager")):
            for query in ("", "startDate=2026-10-18&endDate=2026-12-05&type=work",
                          "status=voided&number=-O-", "q=图册", "month=2025-01"):
                items = self.request(query=query, sid=sid, role=role)
                name, mime, text = self.request(["export"], query, role, sid)
                self.assertEqual((name, mime), (sid + "-tickets.csv", "text/csv"))
                self.assertTrue(text.startswith("\ufeff"))
                header, *rows = csv.reader(io.StringIO(text[1:]))
                self.assertIn("虚构样例", header[1])
                self.assertEqual(len(items), len(rows))
                for item, row in zip(items, rows):
                    detail = self.request([item["id"]], sid=sid, role=role)
                    self.assertEqual({k: detail[k] for k in item}, item)
                    self.assertEqual(row, [sid, detail["stationName"], item["id"],
                                           tickets.TYPES[item["type"]], item["title"],
                                           tickets.STATUSES[item["status"]], item["archivedOn"],
                                           detail["attachment"]["filename"]])
        self.rejects(403, ["export"], sid="S2")
        self.rejects(403, ["export"], method="POST", role="manager")

    def test_legacy_table_is_unchanged_and_csv_quotes_historical_text(self):
        tid = "S1-W-20261105"
        title = '  ＝虚构,"归档"\n第二行'
        self.db.execute("UPDATE tickets_archive SET title=? WHERE id=?", (title, tid))
        columns = list(self.db.execute("PRAGMA table_info(tickets_archive)"))
        self.assertEqual(len(columns), 5)
        tickets.initialize(self.db)
        self.assertEqual(list(self.db.execute("PRAGMA table_info(tickets_archive)")), columns)
        item = self.request([tid])
        self.assertEqual((item["title"], item["status"]), (title, "archived"))
        _, _, text = self.request(["export"], query="number=" + tid)
        header, row = csv.reader(io.StringIO(text[1:]))
        self.assertEqual(row[header.index("档案名称")], "'" + title)

    def test_role_scope_and_read_only(self):
        for role in ("operator", "reviewer", "manager"):
            self.assertTrue(self.request(role=role))
            for method in ("PUT", "POST", "DELETE"):
                self.rejects(403, method=method, role=role)
        self.rejects(403, role="unknown")
        self.rejects(403, role="manager", sid="S3")
        other = self.request(role="manager", sid="S2")[0]
        detail = self.request([other["id"]], role="manager", sid="S2")
        file_path = [other["id"], "attachments", detail["attachment"]["id"]]
        for path in ([], [other["id"]], file_path, file_path + ["pages", "1"]):
            for role in ("operator", "reviewer"):
                self.rejects(403, path, sid="S2", role=role)
            if path:
                self.rejects(404, path, sid="S1", role="manager")

    def test_ticket_and_attachment_must_match(self):
        first, second = self.request()[:2]
        other = self.request(sid="S2", role="manager")[0]
        for item in (second, other):
            detail = self.request([item["id"]], sid=item["stationId"], role="manager")
            path = [first["id"], "attachments", detail["attachment"]["id"]]
            self.rejects(404, path, role="manager")
            self.rejects(404, path + ["pages", "1"], role="manager")
        self.rejects(404, ["unknown"])
        path = [first["id"], "attachments", self.request([first["id"]])["attachment"]["id"]]
        for invalid in ("0", "01", "-1", "3", "a", "9" * 5000):
            self.rejects(404, path + ["pages", invalid])
        self.rejects(404, path + ["pages", "1", "extra"])
        self.rejects(404, path + ["preview"])
        self.rejects(400, path, query="q=foo")

    def assert_pdf(self, data, count):
        self.assertIsInstance(data, bytes)
        self.assertTrue(data.startswith(b"%PDF-1.4"))
        self.assertEqual(data.count(b"/Type /Page "), count)
        self.assertIn(f"/Count {count} ".encode(), data)
        offset = int(re.search(rb"startxref\n(\d+)\n%%EOF\n\Z", data)[1])
        xref = data[offset:].splitlines()
        self.assertEqual(xref[0], b"xref")
        size = int(xref[1].split()[1])
        for index, entry in enumerate(xref[3:2 + size], 1):
            self.assertTrue(data.startswith(f"{index} 0 obj\n".encode(), int(entry[:10])))
        streams = re.findall(rb"/Length (\d+) >>\nstream\n(.*?)endstream", data, re.S)
        self.assertEqual(len(streams), count)
        for length, content in streams:
            self.assertEqual(int(length), len(content))
            self.assertIn("虚构样例".encode("utf-16-be").hex().encode(), content)
        return [content for _, content in streams]

    def test_preview_pages_match_download_for_both_types_and_sites(self):
        for sid, role in (("S1", "operator"), ("S1", "reviewer"), ("S2", "manager")):
            for item in self.request(role=role, sid=sid):
                tid = item["id"]
                detail = self.request([tid], role=role, sid=sid)
                self.assertEqual(detail["stationId"], sid)
                attachment = detail["attachment"]
                path = [tid, "attachments", attachment["id"]]
                name, media, data = self.request(path, role=role, sid=sid)
                self.assertEqual((name, media), (attachment["filename"], "application/pdf"))
                self.assertRegex(name, r"^demo-[A-Z0-9-]+\.pdf$")
                self.assertEqual(attachment["pageCount"], 2)
                streams = self.assert_pdf(data, 2)
                self.assertNotEqual(*streams)
                for number, stream in enumerate(streams, 1):
                    result = self.request(path + ["pages", str(number)], role=role, sid=sid)
                    self.assertEqual((result["page"], result["pageCount"]), (number, 2))
                    self.assertIn(tid, dict(result["fields"]).values())
                    self.assertIn(tid.encode().hex().encode(), stream)
                    preview = base64.b64decode(result["pdfBase64"], validate=True)
                    self.assertEqual(self.assert_pdf(preview, 1), [stream])

    def test_shared_pdf_contract_accepts_named_page_selection(self):
        pages = [dict(heading="虚构目录", fields=[("编号", "A")]),
                 dict(heading="虚构摘要", fields=[("编号", "B")])]
        whole = self.assert_pdf(render_pdf("虚构资料", pages), 2)
        preview = render_pdf(label="虚构资料", pages=pages, selected=2)
        self.assertEqual(self.assert_pdf(preview, 1), whole[1:])
