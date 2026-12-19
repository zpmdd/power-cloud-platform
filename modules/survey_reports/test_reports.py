"""真实业务步骤生成虚构记录。只使用内存库或独立临时库。"""
import csv
from hashlib import sha256
from html.parser import HTMLParser
from io import BytesIO, StringIO
import json
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs
from zipfile import ZipFile

from domain import Problem, report_snapshot
from modules import defects, imagery, knowledge, survey_reports
from modules.evidence.test_evidence import jpeg, png, upload
from modules.imagery import test_imagery as samples
from modules.survey_reports import archive


class Markup(HTMLParser):
    def __init__(self):
        super().__init__()
        self.images = []
        self.tags = []

    def handle_starttag(self, tag, attrs):
        self.tags.append(tag)
        if tag == "img":
            self.images.append(dict(attrs)["src"])


class ReportsTest(unittest.TestCase):
    def setUp(self):
        sample = samples.ImageryTest()
        sample.setUp()
        self.addCleanup(sample.doCleanups)
        self.db, self.send = sample.db, sample.send

    def get(self, path="", sid="S1", role="manager", method="GET", db=None):
        resource, _, query = path.partition("?")
        return survey_reports.handle(db or self.db, method, sid, resource.split("/") if resource else [],
                                     parse_qs(query, keep_blank_values=True), role, {})

    def reject(self, code, *args, **kwargs):
        with self.assertRaises(Problem) as error:
            self.get(*args, **kwargs)
        self.assertEqual(error.exception.status, code, str(error.exception))

    def test_large_lists_keep_the_original_snapshot_and_response_bytes(self):
        from modules.survey_reports import encoding

        for count in (0, 1, 15, 16, 17, 31, 32, 33, 129):
            data = {"tasks": [{"name": "虚构中文☀️"}] * (count+1),
                    "items": [{"id": i, "history": [None, True, False, -7, 2.5, {}, 'a "\\n]\\t']} for i in range(count)],
                    "summary": {"total": count}, "periods": [], "说明": "虚构样例\n\\\""}
            with self.subTest(count=count):
                before = json.dumps(data).encode()
                self.assertEqual(encoding.response(data), before)
                self.assertEqual(encoding.snapshot(data), report_snapshot(data))
                self.assertEqual(json.dumps(data).encode(), before)
        data["items"][-1]["history"].append(float("nan"))
        with self.assertRaises(ValueError):
            encoding.snapshot(data)

    def test_empty_and_scope_checked_first(self):
        self.db.execute("PRAGMA query_only=ON")
        survey_reports.initialize(self.db)
        report = self.get()
        self.assertEqual([report[k] for k in ("tasks", "items", "periods")], [[], [], []])
        self.assertEqual(len(report["devices"]), 8)
        self.assertEqual(report["summary"]["total"], 0)
        self.assertTrue(report["simulation"] and report["exportBlocked"])
        self.assertFalse(self.db.in_transaction)
        self.assertNotEqual(self.get(sid="S2")["snapshot"], report["snapshot"])
        self.reject(409, "export?snapshot=" + report["snapshot"])
        with patch.object(imagery.records, "read", side_effect=AssertionError):
            for role in ("operator", "reviewer", "other"):
                self.reject(403, "export", sid="S2", role=role)
            self.reject(405, method="POST")
            self.reject(404, "unknown")
            self.reject(404, "tasks/" + "a"*32)
            self.reject(404, "?deviceId=S2-D1")
            for path in ("?status=", "?status=approved&status=approved", "?other=x", "?status=clear",
                         "?finding=returned", "?defectStatus=pending", "?startMonth=2026-13", "?taskId=../",
                         "?startMonth=2026-12&endMonth=2026-11", "tasks/"+"a"*32+"?taskId="+"a"*32,
                         "export", "export?snapshot=n", "export?snapshot=&snapshot=", "?snapshot="+"a"*64):
                self.reject(400, path)
        self.reject(404, "?caseId=" + "b"*32)

    def test_task_intersection_periods_and_distinct_counts(self):
        first, second, empty = [samples.register(self.send, key) for key in ("1", "2", "3")]
        with patch.object(imagery, "now", return_value="2024-02-29T23:59:59+08:00"):
            case = self.send("imagery", samples.batch(first))
            url = "imagery/" + case["id"]
            self.send(url + "/actions", samples.step(1, "interpret", "clear"))
        with patch.object(imagery, "now", return_value="2024-03-01T00:00:00+08:00"):
            self.send(url + "/recapture", samples.batch(second, 2))
            self.send(url + "/actions", samples.step(3, "compare"))
            self.send(url + "/actions", samples.step(4, "return"), "reviewer")
            self.send("imagery", dict(samples.batch(second, 3), deviceId="S1-D2"))
        report = self.get()
        s = report["summary"]
        self.assertEqual((s["total"], s["completedTasks"], s["coveredTasks"], s["coveredDevices"]), (2, 3, 2, 2))
        self.assertEqual({t["id"]: t["count"] for t in report["tasks"]}, {first: 1, second: 2, empty: 0})
        self.assertEqual(s["byInitial"], dict(unknown=1, clear=1, abnormal=0))
        self.assertEqual(s["byFinding"], dict(unknown=1, clear=0, abnormal=1))
        self.assertEqual((s["returns"], s["defects"], s["byDefectStatus"]["none"]), (1, 0, 2))
        self.assertEqual([(p["month"], p["total"], p["paired"]) for p in report["periods"]],
                         [("2024-02", 1, 1), ("2024-03", 1, 0)])
        self.assertIn("复检批", report["exportBlocked"])
        self.reject(409, "export?snapshot=" + report["snapshot"])
        self.assertEqual(self.get("tasks/" + empty)["items"], [])
        selected = self.get("tasks/" + first)
        self.assertEqual(selected, self.get("?taskId=" + first))
        self.assertEqual(selected["summary"]["coveredTasks"], 1)
        self.assertEqual(len(self.get("tasks/" + second)["items"]), 2)
        criteria = "?deviceId=S1-D1&status=returned&finding=abnormal&defectStatus=none&endMonth=2024-02"
        self.assertEqual(self.get("tasks/" + second + criteria)["items"], selected["items"])
        self.assertEqual(self.get("?startMonth=2024-03&finding=unknown")["summary"]["total"], 1)
        self.assertEqual(self.get("?startMonth=2024-03&caseId=" + case["id"])["items"], [])
        self.assertEqual(self.get("tasks/" + first + "/export?snapshot=" + selected["snapshot"])[1],
                         "application/zip")
        self.send(url + "/actions", samples.step(5, "compare", "clear"))
        self.send(url + "/actions", samples.step(6, "approve"), "reviewer")
        fresh = self.get("?caseId=" + case["id"])
        self.assertEqual(fresh["items"][0]["finding"], "clear")
        self.assertEqual(fresh["summary"]["byFinding"], dict(unknown=0, clear=1, abnormal=0))
        self.assertEqual(fresh["summary"]["defects"], 0)
        self.assertEqual(fresh["periods"][0]["month"], "2024-02")
        self.assertEqual([s["action"] for s in fresh["items"][0]["history"]],
                         ["capture", "interpret", "recapture", "compare", "return", "compare", "approve"])

    def test_snapshots_bind_versions_even_with_unchanged_totals(self):
        path = samples.submit(self.send)
        original = self.get()
        export = "export?snapshot=" + original["snapshot"]
        self.reject(409, export + "&status=submitted")
        self.reject(409, export, sid="S2")
        self.reject(404, "tasks/" + original["items"][0]["taskId"], sid="S2")
        self.send(path + "/actions", samples.step(4, "approve"), "reviewer")
        self.reject(409, export)
        approved = self.get("?defectStatus=reported")
        item = approved["items"][0]
        self.assertEqual(item["defectId"], item["defect"]["id"])
        self.assertEqual(approved["summary"]["byCategory"],
                         [dict(categoryId="INV-TEMP", categoryName="温度异常", count=1)])
        self.send("aerial/tasks/" + item["taskId"] + "/review", dict(version=3, note="虚构处置"), "reviewer")
        self.reject(409, "export?defectStatus=reported&snapshot=" + approved["snapshot"])
        current = self.get()
        actions = "defects/" + item["defectId"] + "/actions"
        self.send(actions, dict(action="progress", version=1, note="虚构进展"))
        self.assertEqual(current["summary"], self.get()["summary"])
        self.reject(409, "export?snapshot=" + current["snapshot"])
        for index, action in enumerate(("submit", "return", "submit", "archive"), 2):
            self.send(actions, dict(action=action, version=index, note=f"虚构操作 {index}"),
                      "operator" if action == "submit" else "reviewer")
        report = self.get("?defectStatus=archived")
        self.assertEqual(report["summary"]["archived"], 1)
        self.assertEqual(report["items"][0]["defect"]["result"], "虚构操作 4")
        self.assertEqual(len(report["items"][0]["defect"]["history"]), 6)
        self.assertEqual(report.pop("snapshot"), report_snapshot(report))
        self.assertNotIn("actorId", json.dumps(report))
        self.assertNotIn("requestId", json.dumps(report))

    def test_complete_archive_proof_and_escaping(self):
        task = samples.register(self.send)
        first = samples.batch(task)
        first["visible"] = dict(upload(jpeg(), "jpeg"), name='＝虚构,"图".png')
        case = self.send("imagery", first)
        url = "imagery/" + case["id"]
        self.send(url + "/actions", samples.step(1, "interpret", note='=<script>虚构,"说明"</script>'))
        self.send(url + "/recapture", samples.batch(task, 2))
        self.send(url + "/actions", samples.step(3, "compare"))
        self.send(url + "/actions", samples.step(4, "return", note="@退回"), "reviewer")
        self.send(url + "/actions", samples.step(5, "compare", x=0, y=1000))
        final = self.send(url + "/actions", samples.step(6, "approve"), "reviewer")
        self.send("defects/" + final["defectId"] + "/actions",
                  dict(version=1, action="submit", note="\ufeff\u200b+样例\n含,逗号", photos=[upload(png())]))
        self.db.commit()
        self.db.execute("PRAGMA query_only=ON")
        statements = []
        self.db.set_trace_callback(statements.append)
        report = self.get()
        self.db.set_trace_callback(None)
        reads = [" ".join(sql.lower().split()) for sql in statements if "imagery_files" in sql.lower()]
        self.assertEqual(len(reads), 1)
        self.assertIn("length(content)", reads[0])
        self.assertFalse(any("defects_photos" in sql for sql in statements))
        refs = [step[k] for step in final["history"] if "visible" in step for k in ("visible", "thermal")]
        originals = [self.send(url + "/photos/" + ref["id"])[2] for ref in refs]
        name, mime, payload = self.get("export?snapshot=" + report["snapshot"])
        self.assertEqual((name, mime), ("survey-report.zip", "application/zip"))
        self.assertEqual(self.get(), report)
        self.assertFalse(self.db.in_transaction)
        with ZipFile(BytesIO(payload)) as z:
            self.assertIsNone(z.testzip())
            paths = ["images/001-1.jpg"] + [f"images/001-{i}.png" for i in range(2, 5)]
            self.assertCountEqual(z.namelist(), [*paths, "index.html", "details.csv", "checksums.sha256"])
            hashes = [line.split("  ") for line in z.read("checksums.sha256").decode().splitlines()]
            self.assertCountEqual(hashes, [[sha256(z.read(p)).hexdigest(), p] for p in z.namelist()[:-1]])
            html = z.read("index.html").decode()
            parser = Markup()
            parser.feed(html)
            self.assertEqual(parser.images, paths)
            self.assertNotIn("script", parser.tags)
            for token in ("&lt;script&gt;", "虚构航巡报告", "更正比对", "(0, 1000)", "待审核", final["defectId"],
                          report["snapshot"], case["id"], task):
                self.assertIn(token, html)
            csv_data = z.read("details.csv")
            self.assertTrue(csv_data.startswith(b"\xef\xbb\xbf"))
            rows = list(csv.DictReader(StringIO(csv_data.decode("utf-8-sig"))))
            self.assertEqual(len(rows), 11)
            self.assertTrue(all(None not in r and None not in r.values() for r in rows))
            images = [r for r in rows if r["记录类型"] == "原图"]
            self.assertEqual([r["包内路径"] for r in images], paths)
            self.assertEqual([r["图件标号"] for r in rows if r["记录类型"] == "判读"],
                             ["001-1、001-2"] + ["001-3、001-4"] * 4)
            self.assertEqual(rows[-1]["处理状态"], "待审核")
            self.assertEqual(rows[-1]["类别编号"], "INV-TEMP")
            self.assertTrue(images[0]["原文件名"].startswith("'＝"))
            self.assertTrue(any(r["说明"].startswith("'=<") for r in rows))
            self.assertTrue(any(r["说明"] == "'@退回" for r in rows))
            self.assertTrue(any(r["说明"] == "'\ufeff\u200b+样例\n含,逗号" for r in rows))
            for row, path, ref, original in zip(images, paths, refs, originals):
                self.assertEqual(z.read(path), original)
                self.assertEqual((row["影像单号"], row["原图编号"], row["批次任务号"]), (case["id"], ref["id"], task))
                self.assertEqual(row["字节数"], str(len(original)))
                self.assertEqual(row["SHA-256"], sha256(original).hexdigest())
                self.assertIn(row["SHA-256"], html)

    def test_missing_or_substituted_evidence_never_yields_a_package(self):
        case = samples.submit(self.send)
        linked = self.send(case + "/actions", samples.step(4, "approve"), "reviewer")
        self.send("defects/" + linked["defectId"] + "/actions", dict(action="progress", note="虚构维护", version=1))
        self.db.commit()
        report = self.get()
        download = "export?snapshot=" + report["snapshot"]
        for sql in ("DELETE FROM imagery_files WHERE version=3 AND kind='thermal'",
                    "DELETE FROM imagery_steps WHERE version=2",
                    "DELETE FROM defects_history WHERE version=2",
                    "UPDATE defects_records SET status='archived' WHERE version=2",
                    "UPDATE defects_records SET deviceId='S1-D2' WHERE version=2",
                    "DELETE FROM aerial_history WHERE version=3"):
            with self.subTest(sql=sql):
                self.assertGreater(self.db.execute(sql).rowcount, 0)
                self.reject(409)
                self.reject(409, download)
                self.assertTrue(self.db.in_transaction)
                self.db.rollback()
        self.db.execute("""UPDATE imagery_files SET content=(SELECT content FROM imagery_files
            WHERE version=3 AND kind='thermal') WHERE version=3 AND kind='visible'""")
        self.assertEqual(self.get(), report)  # 元数据与字节数相同，下载时必须另验原图。
        self.reject(409, download)
        self.db.rollback()
        self.assertTrue(self.get(download)[2])

    def survey_cases(self):
        cases = []
        for index in range(6):
            def send(path, body, role="operator"):
                return self.send(path, dict(body, requestId=f'{index}-{body["requestId"]}'), role)

            task = samples.register(self.send, str(index))
            first = send("imagery", samples.batch(task))
            path = "imagery/" + first["id"]
            send(path + "/actions", samples.step(1, "interpret"))
            send(path + "/recapture", samples.batch(task, 2))
            send(path + "/actions", samples.step(3, "compare", note=f"虚构批次 {index}"))
            case = send(path + "/actions", samples.step(4, "approve"), "reviewer")
            if index % 2:
                self.send("defects/" + case["defectId"] + "/actions", dict(action="start", version=1))
            cases.append(case)
        self.db.commit()
        return cases

    def test_defect_and_knowledge_lists_check_only_matching_survey_orders_in_batches(self):
        knowledge.initialize(self.db)
        cases = self.survey_cases()
        for i, case in enumerate(cases):
            path = "defects/" + case["defectId"] + "/actions"
            version = 1 + i % 2
            self.send(path, dict(action="submit", version=version, note="虚构处理"))
            self.send(path, dict(action="archive", version=version+1), "reviewer")
        manual = self.send("defects", dict(deviceId="S1-D1", categoryId="INV-TEMP", description="虚构人工记录"))
        self.db.commit()

        def library():
            return knowledge.handle(self.db, "GET", "S1", ["shares"], {}, "reviewer", {})

        def read():
            return self.send("defects"), library()

        queries = []
        self.db.set_trace_callback(queries.append)
        try:
            orders, examples = read()
        finally:
            self.db.set_trace_callback(None)
        ids = [case["defectId"] for case in cases]
        self.assertEqual([o["id"] for o in orders if o["id"] in ids], list(reversed(ids)))
        self.assertEqual({o["id"] for o in examples if o["id"] in ids}, set(ids))
        self.assertIn(manual["id"], [o["id"] for o in orders])
        history = [q for q in queries if "from defects_history" in q.lower() and "defectid in (" in q.lower()]
        self.assertEqual(len(history), 2)
        with patch.object(defects, "SURVEY_BATCH_SIZE", 2):
            self.assertEqual(read(), (orders, examples))
            self.db.execute("UPDATE defects_history SET note='' WHERE defectId=? AND action='submit'", (ids[-1],))
            for route in (lambda: self.send("defects"), library):
                with self.assertRaises(Problem) as problem:
                    route()
                self.assertEqual(problem.exception.status, 409)
            self.assertEqual(self.send("defects/" + manual["id"])["description"], "虚构人工记录")
            selected = defects.handle(self.db, "GET", "S1", [], {"description": ["虚构人工记录"]}, "operator", {})
            self.assertEqual([o["id"] for o in selected], [manual["id"]])
            self.db.rollback()
            self.db.execute("UPDATE defects_history SET note=? WHERE defectId=? AND version=1",
                            ("虚构错配的首步说明", ids[0]))
            for route in (lambda: self.send("defects"), lambda: self.send("defects/" + ids[0]),
                          lambda: self.send("defects/stats"), library):
                with self.assertRaises(Problem) as mismatch:
                    route()
                self.assertEqual(mismatch.exception.status, 409)
            self.db.rollback()
            self.assertEqual(read(), (orders, examples))

    def test_validation_only_compares_each_order_with_its_own_complete_history(self):
        ids = sorted((case["defectId"] for case in self.survey_cases()), reverse=True)

        def validate():
            return defects.survey_orders(self.db, "S1", ids, validate_only=True)

        self.assertEqual(validate(), {})
        orders = defects.survey_orders(self.db, "S1", ids)
        self.assertEqual(set(orders), set(ids))
        for key, (item, _) in orders.items():
            self.assertEqual((key, item["version"]), (item["id"], len(item["history"])))
        for did in (ids[0], ids[2], ids[-1]):
            with self.subTest(did=did):
                self.db.execute("DELETE FROM defects_event_times WHERE stationId='S1' AND defectId=?", (did,))
                self.db.execute("DELETE FROM defects_history WHERE stationId='S1' AND defectId=?", (did,))
                for read in (validate, lambda: defects.survey_orders(self.db, "S1", ids)):
                    with self.assertRaises(Problem) as error:
                        read()
                    self.assertEqual(error.exception.status, 409)
                self.db.rollback()
        self.assertEqual(validate(), {})
        for combined in (ids + ["missing"], ["missing"]):
            with self.assertRaises(Problem) as error:
                defects.survey_orders(self.db, "S1", combined, validate_only=True)
            self.assertEqual(error.exception.status, 409)

    def test_batch_reads_preserve_case_order_and_out_of_filter_checks(self):
        # 同一类别、不同任务及工单，任务筛选仍需核对不在结果集中的其他影像。
        cases = self.survey_cases()
        query = "tasks/" + cases[0]["taskId"]
        statements = []
        self.db.set_trace_callback(statements.append)
        try:
            report = self.get()
            selected = self.get(query)
        finally:
            self.db.set_trace_callback(None)
        self.assertEqual([c["id"] for c in report["items"]], [c["id"] for c in reversed(cases)])
        self.assertEqual(selected["items"], [report["items"][-1]])
        self.assertEqual([len(c["defect"]["history"]) for c in report["items"]], [2, 1]*3)
        for table in ("imagery_steps", "imagery_files", "defects_records", "defects_history",
                      "defects_category_versions"):
            reads = [q for q in statements if "from " + table in q.lower() and "from imagery_cases" not in q.lower()]
            self.assertEqual(len(reads), 2, table)

        with patch.object(imagery.records, "BATCH_SIZE", 2):
            self.assertEqual(self.get(), report)
            self.assertEqual(self.get(query), selected)
            self.db.row_factory = None
            self.assertEqual(self.get(), report)
            self.db.row_factory = sqlite3.Row
            self.db.execute("DELETE FROM defects_event_times WHERE defectId=? AND version=1",
                            (cases[-1]["defectId"],))
            self.reject(409, query)
            self.db.rollback()
            self.assertEqual(self.get(query), selected)

    def test_export_bounds_and_selected_files_only(self):
        for i in range(8):
            task = samples.register(self.send, str(i))
            def send(path, body):
                return self.send(path, dict(body, requestId=f'{i}-{body["requestId"]}'))
            first = send("imagery", samples.batch(task, size=512*1024))
            case = "imagery/" + first["id"]
            send(case + "/actions", samples.step(1, "interpret"))
            send(case + "/recapture", samples.batch(task, 2, 512*1024))
        report = self.get()
        self.assertIsNone(report["exportBlocked"])
        with ZipFile(BytesIO(self.get("export?snapshot=" + report["snapshot"])[2])) as z:
            images = [f for f in z.infolist() if f.filename.startswith("images/")]
            self.assertEqual((len(images), sum(f.file_size for f in images)), (32, 16*1024*1024))
        with patch.object(imagery.records, "original", side_effect=AssertionError):
            for name, value in (("MAX_STEPS", 23), ("MAX_BYTES", 16*1024*1024 - 1)):
                with patch.object(archive, name, value):
                    self.reject(413, "export?snapshot=" + self.get()["snapshot"])
            extra = samples.register(self.send, "9")
            self.send("imagery", samples.batch(extra))
            self.reject(413, "export?snapshot=" + self.get()["snapshot"])
        query = "tasks/" + task
        with patch.object(imagery.records, "original", wraps=imagery.records.original) as fetch:
            _, _, data = self.get(query + "/export?snapshot=" + self.get(query)["snapshot"])
            self.assertEqual(fetch.call_count, 4)
        with ZipFile(BytesIO(data)) as z:
            self.assertNotIn(extra, z.read("index.html").decode())
            self.assertNotIn(extra, z.read("details.csv").decode())

    def test_late_change_cannot_mix_two_read_snapshots(self):
        path = samples.submit(self.send)
        case = self.send(path + "/actions", samples.step(4, "approve"), "reviewer")
        self.db.commit()
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        def connect():
            conn = sqlite3.connect(tmp.name + "/fictional.sqlite")
            self.addCleanup(conn.close)
            conn.row_factory = sqlite3.Row
            return conn
        reader = connect()
        self.db.backup(reader)
        self.assertEqual(reader.execute("PRAGMA journal_mode=WAL").fetchone()[0], "wal")
        writer = connect()
        report = self.get(db=reader)
        download = "export?snapshot=" + report["snapshot"]
        original = imagery.records.original
        states = []

        def update_then_read(db, item, pid):
            if not states:
                with writer:
                    defects.handle(writer, "POST", "S1", [case["defectId"], "actions"], {}, "operator",
                                           dict(action="submit", note="虚构并发处置", version=1))
                self.assertEqual(self.get(db=writer)["summary"]["byDefectStatus"]["submitted"], 1)
            states.append(self.get(db=db)["snapshot"])
            return original(db, item, pid)

        with patch.object(imagery.records, "original", side_effect=update_then_read):
            _, _, data = self.get(download, db=reader)
        self.assertEqual(states, [report["snapshot"]] * 4)
        with ZipFile(BytesIO(data)) as z:
            self.assertNotIn("虚构并发处置", z.read("index.html").decode())
            self.assertIn("待消缺", z.read("details.csv").decode("utf-8-sig"))
        self.reject(409, download, db=reader)
        updated = self.get(db=reader)
        with ZipFile(BytesIO(self.get("export?snapshot=" + updated["snapshot"], db=reader)[2])) as z:
            self.assertIn("虚构并发处置", z.read("index.html").decode())
