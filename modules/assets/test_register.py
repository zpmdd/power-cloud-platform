"""电力云平台 · 虚构设备台账登记及整批导入。"""

import csv
import io
import unittest

import testkit
from domain import Problem, devices
from modules import assets


class RegisterTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        with testkit.transaction(self.db):
            assets.initialize(self.db)
        self.export = self.request("export")[2]
        self.table = list(csv.reader(io.StringIO(self.export.removeprefix("\ufeff"))))

    def request(self, path="", *, method="GET", body=None, role="operator", sid="S1", query=None):
        tail = ["register"] + (path.split("/") if path else [])
        return assets.handle(self.db, method, sid, tail, query or {}, role, body or {})

    def rejected(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as error:
            self.request(*args, **kwargs)
        self.assertEqual(error.exception.status, status)
        self.assertTrue(str(error.exception).strip())

    def edit(self, did, **changes):
        body = self.request(did)
        del body["stationId"], body["id"]
        return dict(body, **changes)

    def file(self, *rows):
        output = io.StringIO(newline="")
        csv.writer(output).writerows([self.table[0], *rows])
        return output.getvalue()

    def preview(self, text):
        return self.request("import", method="POST", body=dict(csv=text, preview=True))

    def confirmation(self, text):
        preview = self.preview(text)
        self.assertTrue(preview["previewId"], preview["rows"])
        return dict(csv=text, preview=False, previewId=preview["previewId"])

    def test_export_and_empty_history(self):
        self.assertTrue(self.export.startswith("\ufeff"))
        self.assertEqual(self.table[0], "设备编号,版本,资产编号,投运日期,登记日期,运维单位,备注".split(","))
        self.assertEqual([r[0] for r in self.table[1:]], [d["id"] for d in devices("S1")])
        for sid in ("S1", "S2"):
            rows = self.request(sid=sid, role="manager")
            self.assertEqual([r["id"] for r in rows], [d["id"] for d in devices(sid)])
            self.assertTrue(all(r["version"] == 1 and r["stationId"] == sid for r in rows))
            self.assertTrue(any(r["commissionedAt"] is None for r in rows))
            self.assertTrue(all("虚构" in r["organization"] for r in rows))
        self.assertEqual(self.request("imports"), [])
        self.assertEqual(self.request("S1-D1/history"), [])
        report = self.preview(self.export)
        self.assertEqual((report["valid"], report["unchanged"], report["changed"]), (8, 8, 0))
        self.assertIsNone(report["previewId"])

    def test_operating_values_persist_in_current_and_history(self):
        operating = dict(rated="20 MVA", quantity=2, runState="检修")
        self.request("S1-D1", method="PUT", body=self.edit("S1-D1", operating=operating))
        self.assertEqual(self.request("S1-D1")["operating"], operating)
        newer = dict(operating, runState="在运")
        self.request("S1-D1", method="PUT", body=self.edit("S1-D1", operating=newer))
        history = self.request("S1-D1/history")
        self.assertEqual([item["operating"] for item in history], [newer, operating])

    def test_single_update_and_empty_dates_do_not_change_device_or_other_versions(self):
        def base_resources():
            return [assets.handle(self.db, "GET", "S1", tail, {}, "operator", {})
                    for tail in ([], ["S1-D1"], ["stats"], ["S1-D1", "binding", "history"])]

        before = base_resources()
        body = self.edit("S1-D1", assetCode=" 示例-甲 ", commissionedAt="2024-02-29",
                         registeredAt="", note='示例，"复核"\n归档')
        saved = self.request("S1-D1", method="PUT", body=body)
        self.assertEqual((saved["assetCode"], saved["version"], saved["registeredAt"]),
                         ("示例-甲", 2, None))
        self.assertEqual(saved, self.request("S1-D1", role="reviewer"))
        self.rejected(409, "S1-D1", method="PUT", body=body)
        self.assertEqual(self.preview(self.request("export")[2])["unchanged"], 8)
        next_row = self.request("S1-D1", method="PUT", body=self.edit("S1-D1", commissionedAt=None))
        self.assertIsNone(next_row["commissionedAt"])
        history = self.request("S1-D1/history")
        self.assertEqual([r["version"] for r in history], [3, 2])
        self.assertEqual(history[1]["note"], body["note"])
        self.assertTrue(all(r["role"] == "operator" and r["batchId"] is None
                            and r["at"].endswith("+08:00") for r in history))
        self.assertEqual(base_resources(), before)

    def test_strict_fields_dates_duplicate_code_and_cell_safety(self):
        before = self.request()
        body = self.edit("S1-D1")
        self.rejected(400, "S1-D1", method="PUT", body=body)
        for changes in (
            {"version": True}, {"stationId": "S2"}, {"id": "S2-D2"}, {"version": 1.0},
            {"assetCode": "  "}, {"assetCode": "a" * 65}, {"organization": "甲" * 81},
            {"registeredAt": False}, {"commissionedAt": "2025-02-29"}, {"registeredAt": "20260401"},
            {"note": "文" * 301}, {"note": " =1"}, {"assetCode": "+样例"}, {"note": "＠样例"},
            {"organization": "\t-样例"}, {"organization": None}, {"assetCode": "甲\x00乙"},
        ):
            with self.subTest(changes=changes):
                self.rejected(400, "S1-D1", method="PUT", body=dict(body, **changes))
        del body["note"]
        self.rejected(400, "S1-D1", method="PUT", body=body)
        self.rejected(409, "S1-D1", method="PUT",
                      body=self.edit("S1-D1", assetCode=self.table[2][2].lower()))
        self.assertEqual(self.request(), before)
        self.assertEqual(self.request("S1-D1/history"), [])

    def test_preflight_marks_every_bad_line_without_writing(self):
        original = self.request()
        a, b, c, d, e, f, g = self.table[1:8]
        a[-1] = '虚构,含"引号"\n第二行'
        b[2], c[2] = "Code-01", "code-01"
        d[3] = "2026-02-29"
        e[0] = "S2-D5"
        f[1] = "9"
        g[-1] = "=1"
        text = self.file(a, [], b, c, d, e, f, g, ["S1-D8"], ["未知", "1", "x"])
        report = self.preview(text)
        self.assertEqual((report["total"], report["invalid"], report["changed"]), (9, 8, 1))
        self.assertEqual([r["line"] for r in report["rows"]], [2, 5, 6, 7, 8, 9, 10, 11, 12])
        self.assertTrue(all(r["errors"] for r in report["rows"][1:]))
        self.assertIsNone(report["previewId"])
        self.assertEqual(self.request(), original)
        self.assertEqual(self.request("imports"), [])
        a[2] = self.table[8][2].lower()
        self.assertIn("占用", self.preview(self.file(a))["rows"][0]["errors"][0])
        self.assertEqual(self.preview(self.file(a, a))["invalid"], 2)

    def test_malformed_csv_and_invalid_request_shapes(self):
        for text in ("", None, 12, "错误表头", self.file(), self.file() + '"未关闭',
                     self.file(*([self.table[1]] * 101)), "甲" * 8193, self.file() + "\ufffd"):
            self.rejected(400, "import", method="POST", body=dict(preview=True, csv=text))
        for body in ({"csv": self.export}, {"csv": self.export, "preview": 1},
                     {"csv": self.export, "preview": False},
                     {"csv": self.export, "preview": False, "previewId": None},
                     {"csv": self.export, "preview": True, "extra": 1}):
            self.rejected(400, "import", method="POST", body=body)
        self.rejected(400, "export", query={"sid": ["S2"]})
        self.rejected(404, "imports/unknown")
        self.rejected(404, "missing/history")
        self.rejected(404, "S1-D9", method="PUT", body=self.edit("S1-D1"))
        self.assertEqual(self.request("imports"), [])

    def test_confirm_swap_snapshot_replay_and_idempotent_seed(self):
        a, b, c = self.table[1:4]
        a[2], b[2] = b[2], a[2]
        b[-1] = '虚构,含"引号"\n第二行'
        text = "\ufeff" + self.file(a, c, [], b)
        body = self.confirmation(text)
        self.assertEqual(self.request("imports"), [])
        saved = self.request("import", method="POST", body=body)
        self.assertEqual((saved["total"], saved["imported"], saved["unchanged"]), (3, 2, 1))
        self.assertEqual([r["line"] for r in saved["rows"]], [2, 5])
        self.assertEqual(self.request(c[0])["version"], 1)
        self.assertEqual(self.request(a[0])["assetCode"], a[2])
        self.assertEqual(self.request(b[0])["assetCode"], b[2])
        self.assertEqual(self.request(b[0])["note"], b[-1])
        self.assertEqual(self.request(b[0] + "/history")[0]["batchId"], saved["id"])
        self.rejected(409, "import", method="POST", body=body)
        self.assertEqual(self.preview(text)["invalid"], 2)
        self.request(a[0], method="PUT", body=self.edit(a[0], note="后续虚构修订"))
        assets.initialize(self.db)
        self.assertEqual(self.request(a[0])["version"], 3)
        self.assertEqual(self.request("imports/" + saved["id"], role="reviewer"), saved)
        self.assertEqual(self.request("imports"), [{k: v for k, v in saved.items() if k != "rows"}])
        self.assertEqual(testkit.orphans(self.db), [])

    def test_changed_file_row_or_competing_number_blocks_entire_batch(self):
        a, b = self.table[1:3]
        a[2], b[2] = "DEMO-X", "DEMO-Y"
        text = self.file(a, b)
        body = self.confirmation(text)
        self.rejected(409, "import", method="POST", body=dict(body, csv=text + "\n"))
        self.request("S1-D4", method="PUT", body=self.edit("S1-D4", assetCode="demo-y"))
        self.rejected(409, "import", method="POST", body=body)
        b[2] = "DEMO-Z"
        body = self.confirmation(self.file(a, b))
        self.request(b[0], method="PUT", body=self.edit(b[0], note="另一处修订"))
        self.rejected(409, "import", method="POST", body=body)
        self.assertEqual(self.request(b[0])["note"], "另一处修订")
        self.assertEqual(self.request(a[0] + "/history"), [])
        self.assertEqual(self.request("imports"), [])

    def test_mid_batch_failure_and_external_rollback_leave_no_partial_data(self):
        before = self.request()
        a, b = self.table[1:3]
        a[-1] = b[-1] = "虚构导入"
        body = self.confirmation(self.file(a, b))
        testkit.reject_write(self.db, "reject_second_row", "assets_register", "NEW.`line`=3")
        self.db.begin_write()
        self.rejected(409, "import", method="POST", body=body)
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(self.request(), before)
        self.assertEqual(self.request("imports"), [])
        self.assertEqual(self.request(a[0] + "/history"), [])
        self.db.rollback()
        testkit.allow_write(self.db, "reject_second_row")
        self.db.begin_write()
        self.request("import", method="POST", body=body)
        self.assertEqual(len(self.request("imports")), 1)
        self.db.rollback()
        self.assertEqual(self.request(), before)
        self.assertEqual(self.request("imports"), [])

    def test_station_and_role_boundaries(self):
        self.rejected(403, sid="S2")
        self.rejected(403, "export", sid="S2", role="reviewer")
        self.rejected(404, "S2-D1", role="manager")
        self.rejected(404, "S2-D1/history", role="manager")
        self.rejected(404, "S2-D1", method="PUT", body=self.edit("S1-D1"))
        other = self.request("export", sid="S2", role="manager")[2]
        self.assertNotIn("S1-", other)
        self.assertEqual(self.preview(other)["invalid"], 8)
        row = self.table[1]
        row[-1] = "虚构导入"
        text = self.file(row)
        body = self.confirmation(text)
        for role in ("reviewer", "manager"):
            self.assertEqual(self.request("export", role=role)[2], self.export)
            self.rejected(403, "S1-D1", method="PUT", role=role, body=self.edit("S1-D1", note="示例"))
            self.rejected(403, "import", method="POST", role=role, body=dict(preview=True, csv=text))
            self.rejected(403, "import", method="POST", role=role, body=body)
        batch = self.request("import", method="POST", body=body)
        self.rejected(404, "imports/" + batch["id"], sid="S2", role="manager")
        self.assertEqual(self.request("imports", sid="S2", role="manager"), [])
        self.assertEqual(self.request("export", sid="S2", role="manager")[2], other)
