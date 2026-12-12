"""工器具 CSV 演示样例，检查预检、整批确认和历史回查。"""
import sqlite3
import unittest
from unittest.mock import patch

from domain import Problem
from modules import equipment


class ImportTests(unittest.TestCase):
    def setUp(self):
        clock = patch.object(equipment, "now", return_value="2026-12-12T12:00:00+08:00")
        clock.start()
        self.addCleanup(clock.stop)
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.addCleanup(self.db.close)
        equipment.initialize(self.db)
        self.csv = self.call("imports/template")[2]
        self.header, self.first, self.second = self.csv.splitlines()

    def call(self, path, body=None, role="operator", sid="S1", method=None):
        verb = method or ("GET" if body is None else "POST")
        return equipment.handle(self.db, verb, sid, path.split("/"), {}, role, body or {})

    def error(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as result:
            self.call(*args, **kwargs)
        self.assertEqual(result.exception.status, status, str(result.exception))
        return str(result.exception)

    def preview(self, text):
        return self.call("imports/preview", dict(csv=text))

    def confirmation(self):
        return dict(csv=self.csv, version=self.preview(self.csv)["version"])

    def test_template_preview_does_not_write(self):
        name, mime, contents = self.call("imports/template", role="manager", sid="S2")
        self.assertTrue(name.endswith(".csv"))
        self.assertEqual(mime, "text/csv")
        self.assertTrue(contents.startswith("\ufeff项目部,"))
        self.assertIn("虚构", contents)
        changes = self.db.total_changes
        result = self.preview(contents.removeprefix("\ufeff").replace("\r\n", "\n"))
        self.assertEqual((result["valid"], result["invalid"], result["duplicates"]), (2, 0, 0))
        self.assertEqual(result["rows"][0]["nextCheckDate"], "2026-11-30")
        self.assertIsNone(result["rows"][1]["nextCheckDate"])
        self.assertEqual(self.db.total_changes, changes)
        self.assertEqual(self.call("imports")["items"], [])

    def test_reports_physical_lines_bad_fields_and_all_duplicate_rows(self):
        rows = [
            self.header,
            self.first.replace("虚构导入样例", '"备注,含逗号\n第二行"'),
            self.second.replace("SAMPLE-02", "  sample-01 "),
            self.first.replace("SAMPLE-01", "demo-01"),
            self.first.replace("SAMPLE-01", "X").replace(",6,", ",1.5,"),
            self.first.replace("SAMPLE-01", "Y").replace("2026-05-31", "2026-02-29"),
            self.first.replace("SAMPLE-01", "Z").replace("在库", "无效"),
            "少列,虚构",
            self.second,
        ]
        text = "\n".join(rows)
        result = self.preview(text)
        self.assertEqual((result["total"], result["valid"], result["invalid"], result["duplicates"]),
                         (8, 1, 7, 3))
        self.assertIsNone(result["version"])
        self.assertEqual([r["line"] for r in result["rows"]], [2, 4, 5, 6, 7, 8, 9, 10])
        for row, hint in zip(result["rows"], ["第 4 行", "第 2 行", "本站", "周期", "日期", "状态", "列"]):
            self.assertIn(hint, " ".join(row["errors"]))
        self.assertEqual(result["rows"][-1]["errors"], [])
        self.error(400, "imports/confirm", dict(csv=text, version=None))
        self.error(409, "imports/confirm", dict(csv=text, version=self.confirmation()["version"]))
        self.assertEqual(len(self.call("tools")["items"]), 4)
        self.assertEqual(self.call("imports")["items"], [])

    def test_rejects_invalid_files_and_unexpected_fields(self):
        for text in (None, [], "", " ", "\ud800", self.header, self.header + "\n\n",
                     "名称,编号\n虚构,1", self.header + '\n"未闭合', "1" * (24 * 1024 + 1),
                     self.header + "\n" + (self.first + "\n") * 101):
            with self.subTest(length=len(text) if isinstance(text, str) else None):
                self.error(400, "imports/preview", dict(csv=text))
        self.error(400, "imports/preview", dict(csv=self.csv, stationId="S2"))
        self.error(400, "imports/confirm", dict(csv=self.csv))
        self.error(400, "imports/confirm", dict(self.confirmation(), rows=[]))
        self.error(404, "imports/not-present")
        self.error(404, "imports/template/extra")

    def test_full_batch_and_station_local_codes(self):
        text = "\n".join([self.header] + [
            self.second.replace("SAMPLE-02", f"SAMPLE-{n:03}") for n in range(100)])
        report = self.preview(text)
        self.assertEqual(report["valid"], 100)
        batch = self.call("imports/confirm", dict(csv=text, version=report["version"]))
        self.assertEqual([r["line"] for r in batch["rows"]], list(range(2, 102)))
        self.assertEqual(len({r["toolId"] for r in batch["rows"]}), 100)
        self.assertEqual(len(self.call("tools")["items"]), 104)
        self.assertEqual(len(self.call("tools", role="manager", sid="S2")["items"]), 4)
        # 同号仍在另一站使用，不应影响本站已释放编号的导入。
        self.call("tools/S1-T1", dict(version=1, code="RENUMBERED"), method="PUT")
        other = self.csv.replace("SAMPLE-01", "demo-01")
        self.assertEqual(self.preview(other)["duplicates"], 0)

    def test_snapshot_survives_edits_and_reinitialization(self):
        body = self.confirmation()
        original_events = self.call("events")
        batch = self.call("imports/confirm", body)
        self.assertEqual((batch["total"], batch["imported"]), (2, 2))
        self.assertEqual(len(self.call("tools")["items"]), 6)
        self.assertEqual(self.preview(self.csv)["duplicates"], 2)
        self.error(409, "imports/confirm", body)
        path = "imports/" + batch["id"]
        tool = "tools/" + batch["rows"][0]["toolId"]
        self.call(tool, dict(version=1, code="UPDATED"), method="PUT")
        self.db.commit()
        equipment.initialize(self.db)
        self.assertEqual(self.call(path, role="reviewer"), batch)
        self.assertEqual(self.call(path)["rows"][0]["code"], "SAMPLE-01")
        self.assertEqual(self.call(tool)["code"], "UPDATED")
        summary = self.call("imports", role="manager")["items"]
        self.assertEqual(len(summary), 1)
        self.assertEqual(summary[0]["id"], batch["id"])
        self.assertNotIn("rows", summary[0])
        self.assertEqual(self.call("events"), original_events)
        self.assertEqual(self.call("imports", role="manager", sid="S2")["items"], [])
        self.error(404, path, role="manager", sid="S2")

    def test_forbidden_roles_and_site(self):
        for role in ("reviewer", "manager"):
            self.error(403, "imports/preview", dict(csv=self.csv), role)
            self.error(403, "imports/confirm", self.confirmation(), role)
        self.error(403, "imports", sid="S2")
        self.error(403, "imports/template", sid="S2")
        self.error(403, "imports/confirm", self.confirmation(), sid="S2")

    def test_rechecks_file_and_conflicting_manual_write(self):
        body = self.confirmation()
        self.error(409, "imports/confirm", dict(body, csv=self.csv.replace("SAMPLE-01", "DIFFERENT")))
        self.call("tools", dict(code="sample-02", project="虚构", name="虚构", status="stored",
                                cycleMonths=6))
        self.error(409, "imports/confirm", body)
        self.assertEqual(self.preview(self.csv)["duplicates"], 1)
        self.assertEqual(len(self.call("tools")["items"]), 5)
        self.assertEqual(self.call("imports")["items"], [])

    def test_batch_failure_rolls_back_only_this_import(self):
        body = self.confirmation()
        self.db.execute("""CREATE TEMP TRIGGER simulate_failure BEFORE INSERT ON equipment_records
                           WHEN NEW.kind='imports' BEGIN SELECT RAISE(ABORT,'模拟批次写入失败'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.call("imports/confirm", body)
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(len(self.call("tools")["items"]), 4)
        self.assertEqual(self.call("imports")["items"], [])
        self.db.execute("DROP TRIGGER simulate_failure")
        self.db.execute("SAVEPOINT caller")
        self.call("imports/confirm", body)
        self.db.execute("ROLLBACK TO caller")
        self.assertEqual(len(self.call("tools")["items"]), 4)
        self.assertEqual(self.call("imports")["items"], [])
