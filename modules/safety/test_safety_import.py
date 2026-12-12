"""虚构隐患样表。在独立数据库核对预检、整批登记、重试及原业务查询。"""
import csv
import io
import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from domain import Problem
from modules import safety


IMPORT = "hazards/import"
HEADER = "站点编号,项目部,隐患位置,隐患内容,整改责任人,发现日期,整改期限"


class HazardImportTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        with self.db:
            safety.initialize(self.db)
        clock = patch.object(safety, "now", return_value="2026-12-12T14:00:00+08:00")
        clock.start()
        self.addCleanup(clock.stop)
        self.name, self.mime, self.csv = self.call(IMPORT)
        self.header, self.a, self.b = self.csv.splitlines()

    def call(self, path, body=None, role="operator", sid="S1", method=None):
        url = urlsplit(path)
        with self.db:
            read_only = body is None or body.get("preview") is True
            self.db.execute("BEGIN" if read_only else "BEGIN IMMEDIATE")
            return safety.handle(self.db, method or ("GET" if body is None else "POST"),
                                 sid, url.path.split("/"), parse_qs(url.query, keep_blank_values=True),
                                 role, body)

    def rejected(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertTrue(str(caught.exception))
        return str(caught.exception)

    def preview(self, text):
        return self.call(IMPORT, dict(csv=text, preview=True))

    def confirm_body(self, text, request_id="fiction-1"):
        report = self.preview(text)
        self.assertEqual(report["invalid"], 0)
        return dict(csv=text, preview=False, previewId=report["previewId"], requestId=request_id)

    def test_sample_station_access_and_readonly_preview(self):
        self.assertIn("虚构", self.name)
        self.assertEqual((self.mime, self.header), ("text/csv", "\ufeff" + HEADER))
        second = self.call(IMPORT, role="manager", sid="S2")[2]
        self.assertIn("S2,示例二部（虚构）", second)
        self.assertNotIn("S1,", second)
        self.assertEqual(self.call(IMPORT, role="reviewer")[2], self.csv)
        self.rejected(403, IMPORT, sid="S2")
        self.rejected(400, IMPORT + "?project=x")
        self.rejected(404, IMPORT, {}, method="PUT")
        for body in (dict(csv=self.csv, preview=True), self.confirm_body(self.csv)):
            for role in ("reviewer", "manager"):
                self.rejected(403, IMPORT, body, role=role)
            self.rejected(403, IMPORT, body, sid="S2")
        before = self.db.total_changes
        self.db.execute("PRAGMA query_only=ON")
        report = self.preview(self.csv)
        self.assertNotIn("hazards", report)
        self.assertEqual((report["stationId"], report["total"], report["valid"], report["invalid"]),
                         ("S1", 2, 2, 0))
        self.assertEqual([r["line"] for r in report["rows"]], [2, 3])
        self.assertEqual(self.preview(self.csv)["previewId"], report["previewId"])
        self.assertNotEqual(self.preview(self.csv[1:])["previewId"], report["previewId"])
        self.assertEqual(self.preview(second)["invalid"], 2)
        self.assertEqual(self.db.total_changes, before)

    def test_csv_format_empty_other_templates_and_limits(self):
        for text in ("", "  ", self.header + "\n\n", "\ufffd", "\ud800", None, 5):
            self.rejected(400, IMPORT, dict(preview=True, csv=text))
        for header in ("项目部,事件类型,发生时间,事件描述", "电站编号,巡检方案编号,方案版本,计划开始日期,计划结束日期",
                       "电站编号,生产方案编号,方案版本,计划开始日期,计划结束日期", HEADER + ",检查编号",
                       HEADER.replace("整改责任人", "负责人")):
            error = self.rejected(400, IMPORT, dict(preview=True, csv=header + "\n" + self.a))
            self.assertIn("第 1 行表头", error)
        error = self.rejected(400, IMPORT, dict(preview=True, csv=self.csv + '\n"虚构'))
        self.assertIn("第 5 行", error)
        good = "\n".join([self.header] + [self.a.replace("区A", f"区{i}") for i in range(20)])
        self.assertEqual(self.preview(good)["valid"], 20)
        over = self.rejected(400, IMPORT, dict(preview=True, csv=good + "\n" + self.b))
        self.assertIn("第 22 行", over)
        exact = good + "\n" * (16384 - len(good.encode()))
        self.rejected(400, IMPORT, dict(preview=True, csv=exact + "\n"))
        self.assertEqual(self.call(IMPORT, self.confirm_body(exact))["imported"], 20)

    def test_row_numbers_multiple_errors_and_fictional_codes(self):
        quoted = self.a.replace("标识字迹模糊（虚构）", '"标识,""示例""\n模糊（虚构）"')
        wrong = self.b.replace("示例区B（虚构）", "虚构地点").replace("示例组B（虚构）", "虚构人员")
        text = "\n".join([HEADER, quoted, "", ",,,,,,", self.b.replace("S1,", "S2,"),
                          self.a.replace("2026-11-30", "2026-02-29").replace("2026-12-05", "20261205"),
                          self.b.replace("2026-12-01", "2026-12-13"), wrong, self.a + ",", self.b])
        report = self.preview(text)
        self.assertIsNone(report["previewId"])
        self.assertEqual((report["invalid"], report["valid"]), (6, 2))
        rows = {row["line"]: row for row in report["rows"]}
        self.assertEqual(rows[2]["description"], '标识,"示例"\n模糊（虚构）')
        self.assertEqual(len(rows[5]["errors"]), 7)
        self.assertIn("跨站", rows[6]["errors"][0])
        self.assertEqual(len(rows[7]["errors"]), 2)
        self.assertIn("不能晚于今天", rows[8]["errors"][0])
        self.assertIn("不能早于发现日期", rows[8]["errors"][1])
        self.assertEqual(len(rows[9]["errors"]), 2)
        for value in ("虚构地点", "虚构人员"):
            self.assertNotIn(value, json.dumps(report, ensure_ascii=False))
        self.assertIn("7 列", rows[10]["errors"][0])
        self.assertEqual(rows[11]["errors"], [])
        self.assertEqual(len(self.call("hazards")), 1)

    def test_all_duplicate_rows_and_changed_assignment(self):
        modified = self.a.replace("组A", "组ABC123").replace("12-05", "12-10")
        text = "\n".join([self.header, self.a, self.b, " " + modified, self.a])
        report = self.preview(text)
        self.assertEqual((report["invalid"], report["valid"], report["previewId"]), (3, 1, None))
        self.assertIn("第 4 行", report["rows"][0]["errors"][0])
        for row in report["rows"][2:]:
            self.assertIn("第 2 行", row["errors"][0])
        multi = self.a.replace("标识字迹模糊（虚构）", '"标识\r\n模糊（虚构）"')
        repeated = self.preview("\n".join([self.header, multi, multi.replace("\r\n", "\n")]))
        self.assertEqual(repeated["invalid"], 2)
        self.assertIn("第 4 行", repeated["rows"][0]["errors"][0])

    def test_invalid_request_and_changed_preview(self):
        body = self.confirm_body(self.csv)
        for bad in ({}, dict(csv=self.csv, preview=1), dict(preview=True, csv=self.csv, version=1),
                    dict(body, previewId=None), dict(body, inspectionId="S1-I1"), dict(body, status="submitted"),
                    dict(body, preview=True), dict(body, requestId=" "), dict(body, requestId="a" * 129)):
            self.rejected(400, IMPORT, bad)
        self.rejected(409, IMPORT, dict(body, csv=self.csv[1:]))
        self.rejected(409, IMPORT, dict(body, previewId="f" * 64))
        self.assertEqual(len(self.call("hazards")), 1)

    def test_registration_and_original_dates_in_reports(self):
        linked = self.call("hazards?inspectionId=S1-I1")
        inspections = self.call("inspections")
        other = self.call("hazards", sid="S2", role="manager")
        result = self.call(IMPORT, self.confirm_body(self.csv))
        self.assertEqual((result["stationId"], result["imported"]), ("S1", 2))
        hazards = result["hazards"]
        self.assertEqual([h["foundDate"] for h in hazards], ["2026-11-30", "2026-12-01"])
        self.assertEqual(len({h["id"] for h in hazards}), 2)
        for item in hazards:
            self.assertEqual(self.call("hazards/" + item["id"]), item)
            self.assertEqual((item["status"], item["version"], item["inspectionId"],
                              item["archivedAt"], item["rectification"]), ("registered", 1, None, None, ""))
            self.assertEqual(item["history"], [dict(action="register", role="operator",
                                                    at=safety.now(), note=item["description"])])
        self.assertEqual(self.call("hazards?inspectionId=S1-I1"), linked)
        self.assertEqual(self.call("inspections"), inspections)
        self.assertEqual(self.call("hazards", sid="S2", role="manager"), other)
        self.assertEqual(self.call("hazards?week=2026-W49&status=registered"), hazards[::-1])
        self.assertEqual(self.call("hazards?week=2026-W50"), [])
        for query, counts in (("week=2026-W49", (2, 1, 3)), ("week=2026-W50", (0, 3, 3)),
                              ("month=2026-11", (2, 0, 2)), ("month=2026-12", (1, 2, 3))):
            stats = self.call("stats?" + query)
            self.assertEqual((stats["hazardCount"], stats["openAtStart"], stats["openAtEnd"]), counts)
            self.assertEqual((stats["submissionCount"], stats["returnCount"], stats["closedCount"]),
                             (0, 0, 0))
        query = "week=2026-W49&project=示例一部（虚构）"
        expected = [(h["id"], h["foundDate"]) for h in hazards[::-1]]
        details = self.call("stats/details?metric=hazardCount&" + query)
        self.assertEqual([(r["id"], r["date"]) for r in details], expected)
        output = self.call("export?" + query)[2]
        actual = [(r["编号"], r["业务日期"]) for r in csv.DictReader(io.StringIO(output[1:]))
                  if r["行类型"] == "明细" and r["指标"] == "发现隐患"]
        self.assertEqual(actual, expected)

    def test_retry_after_reassignment_and_upgrade(self):
        original = self.call("hazards")
        with self.db:
            self.db.execute("DROP TABLE safety_hazard_imports")
            safety.initialize(self.db)
        self.assertEqual(self.call("hazards"), original)
        body = self.confirm_body(self.csv)
        other = self.confirm_body(self.csv.replace("示例区", "示例区C"))
        receipt = self.call(IMPORT, body)
        path = "hazards/" + receipt["hazards"][0]["id"]
        change = dict(version=1, reason="虚构轮换", owner="示例组C（虚构）", dueDate="2026-12-15")
        current = self.call(path, change, method="PUT")
        self.rejected(409, path, change, method="PUT")
        with self.db:
            safety.initialize(self.db)
        before = self.db.total_changes
        self.assertEqual(self.call(IMPORT, body), receipt)
        self.assertEqual(self.call(path), current)
        self.assertIn("请求号", self.rejected(409, IMPORT, other))
        self.assertIn("第 2 行", self.rejected(409, IMPORT, dict(body, requestId="fiction-2")))
        self.assertEqual(self.preview(self.csv)["invalid"], 2)
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(len(self.call("hazards")), 3)

    def test_late_linked_registration_rechecked_even_after_closure(self):
        text = self.csv.replace("2026-12-01", "2026-11-03")
        body = self.confirm_body(text)
        linked = self.call("hazards", dict(inspectionId="S1-I1", location="示例区B（虚构）",
                                           description="资料标签缺失（虚构）", owner="示例组C（虚构）",
                                           dueDate="2026-11-07"))
        path = "hazards/" + linked["id"] + "/actions"
        self.call(path, dict(action="submit", version=1, note="虚构整改"))
        self.call(path, dict(action="archive", version=2), role="reviewer")
        before = self.call("hazards")
        self.assertIn("第 3 行", self.rejected(409, IMPORT, body))
        self.assertEqual(self.preview(text)["invalid"], 1)
        self.assertEqual(self.call("hazards"), before)
        self.assertEqual(self.db.execute("SELECT count(*) FROM safety_hazard_imports").fetchone()[0], 0)

    def test_second_row_failure_does_not_commit_or_rollback_caller(self):
        body = self.confirm_body(self.csv)
        self.db.execute("BEGIN IMMEDIATE")
        linked = safety.handle(self.db, "POST", "S1", ["hazards", "S1-H1", "actions"], {},
                               "operator", dict(action="submit", version=1, note="虚构整改"))
        # 两条记录使用相同生成编号，模拟第一条写入后第二条冲突。
        with patch.object(safety.imports, "uuid4") as generate, self.assertRaises(Problem) as caught:
            generate.return_value.hex = "fiction-collision"
            safety.handle(self.db, "POST", "S1", IMPORT.split("/"), {}, "operator", body)
        self.assertEqual(caught.exception.status, 409)
        self.assertIn("第 3 行", str(caught.exception))
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(safety.handle(self.db, "GET", "S1", ["hazards"], {}, "operator", {}), [linked])
        self.assertEqual(self.db.execute("SELECT count(*) FROM safety_hazard_imports").fetchone()[0], 0)
        safety.handle(self.db, "POST", "S1", IMPORT.split("/"), {}, "operator", body)
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(self.call("hazards")[0]["version"], 1)
        self.assertEqual(self.call(IMPORT, body)["imported"], 2)

    def test_concurrent_confirm_and_reopen(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "fiction.sqlite"
            with closing(sqlite3.connect(path)) as db, db:
                safety.initialize(db)
            gate = Barrier(2, timeout=5)

            def submit(body):
                try:
                    with closing(sqlite3.connect(path)) as db, db:
                        gate.wait()
                        db.execute("BEGIN IMMEDIATE")
                        return 200, safety.handle(db, "POST", "S1", IMPORT.split("/"), {}, "operator", body)
                except Problem as error:
                    return error.status, None

            body = self.confirm_body(self.csv)
            other = self.confirm_body(self.csv.replace("示例区", "示例区C"), "fiction-2")
            with ThreadPoolExecutor(2) as pool:
                first, retry = pool.map(submit, (body, body))
                self.assertEqual(first[0], 200)
                self.assertEqual(first, retry)
                results = pool.map(submit, (other, dict(other, requestId="fiction-3")))
                self.assertEqual(sorted(code for code, _ in results), [200, 409])
            with closing(sqlite3.connect(path)) as db, db:
                safety.initialize(db)
                self.assertEqual(db.execute("SELECT count(*) FROM safety_hazard_imports").fetchone()[0], 2)
                current = safety.handle(db, "GET", "S1", ["hazards"], {}, "manager", {})
                self.assertEqual(len(current), 5)
                replay = safety.handle(db, "POST", "S1", IMPORT.split("/"), {}, "operator", body)
                self.assertEqual(replay, first[1])
