"""站内查询、附件关联及 PDF 导出回归。"""
import base64
import csv
import io
import json
import re
import sqlite3
import unittest
from urllib.parse import parse_qs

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
