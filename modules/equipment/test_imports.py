"""事件与工器具 CSV 虚构样例，检查预检、整批确认和历史回查。"""
import sqlite3
import unittest
from unittest.mock import patch

from domain import Problem
from modules import equipment


class ImportFixture(unittest.TestCase):
    base = "imports"

    def setUp(self):
        clock = patch.object(equipment, "now", return_value="2026-12-12T12:00:00+08:00")
        clock.start()
        self.addCleanup(clock.stop)
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.addCleanup(self.db.close)
        equipment.initialize(self.db)
        self.csv = self.call(self.base + "/template")[2]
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
        return self.call(self.base + "/preview", dict(csv=text))

    def confirmation(self):
        return dict(csv=self.csv, version=self.preview(self.csv)["version"])


class ImportTests(ImportFixture):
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


class EventImportTests(ImportFixture):
    base = "event-imports"

    def test_corrections_preserve_batch_and_block_current_and_prior_duplicates(self):
        original = self.confirmation()
        batch = self.call("event-imports/confirm", original)
        first, second = batch["rows"]
        one, two = ["events/" + row["eventId"] for row in (first, second)]

        def correction(row, version=1):
            return dict(version=version, reason="虚构核对登记",
                        **{key: row[key] for key in ("project", "type", "description", "occurredAt")})

        # 更正不允许合并两条事件。修改发现时间不能绕开查重。
        self.error(409, one, dict(correction(second), foundAt="2026-12-01T00:00"), method="PUT")
        pending = self.header + "\n" + self.first.replace("08:15", "08:16")
        staged = dict(csv=pending, version=self.preview(pending)["version"])
        self.assertTrue(staged["version"])
        middle = self.call(one, dict(version=1, reason="虚构时间核对",
                                     occurredAt="2026-11-23T08:16"), method="PUT")
        current = self.call(one, dict(version=2, reason="虚构描述核对",
                                      description=first["description"] + "修订"), method="PUT")
        for snapshot in (first, middle, current):
            self.error(409, two, correction(snapshot), method="PUT")
        self.assertEqual(self.call(one), current)
        self.assertEqual(self.call(two)["version"], 1)
        self.error(409, "event-imports/confirm", staged)
        self.error(409, "event-imports/confirm", original)
        self.assertEqual(self.preview(self.csv)["duplicates"], 2)
        self.assertEqual(self.preview(pending)["duplicates"], 1)
        self.assertEqual(self.preview(pending + "修订")["duplicates"], 1)
        self.assertEqual(self.call("event-imports/" + batch["id"]), batch)
        self.assertEqual(len(self.call("event-imports")["items"]), 1)
        self.assertEqual(len(self.call("events")["items"]), 5)
        # 同一事件有留痕地改回原资料，保留中间版本的查重依据。
        restored = self.call(one, correction(first, 3), method="PUT")
        self.assertEqual(restored["version"], 4)
        self.assertEqual(restored["history"][:-1], current["history"])
        self.assertEqual(self.preview(pending + "修订")["duplicates"], 1)
        self.assertEqual(self.call("event-imports/" + batch["id"]), batch)

    def test_correction_duplicate_scope_does_not_include_another_station(self):
        other = self.call("events/S2-E1", role="manager", sid="S2")
        body = dict(version=1, reason="虚构站点范围验证",
                    **{key: other[key] for key in ("project", "type", "occurredAt", "description")})
        saved = self.call("events/S1-E1", body, method="PUT")
        self.assertEqual(saved["stationId"], "S1")
        self.assertEqual(self.call("events/S2-E1", role="manager", sid="S2"), other)

    def test_optional_discovery_column_preserves_old_format_and_duplicate_key(self):
        old = self.preview(self.csv)
        self.assertTrue(all("foundAt" not in row for row in old["rows"]))
        header = self.header + ",发现时间"
        with_time = self.first + ",2026-12-01 00:00:01"
        text = "\n".join([header, with_time, self.second + ","])
        report = self.preview(text)
        self.assertEqual(report["valid"], 2)
        self.assertEqual(report["rows"][0]["foundAt"], "2026-12-01T00:00:01+08:00")
        self.assertNotIn("foundAt", report["rows"][1])
        self.error(409, "event-imports/confirm", dict(csv=text, version=old["version"]))
        bad = self.preview("\n".join([header, self.first, self.first + ",2026-11-23 08:14",
                                      self.second + ",2027-01-01 00:00", self.second + ",日期无效"]))
        self.assertIsNone(bad["version"])
        for row, hint in zip(bad["rows"], ("5 列", "早于", "当前时间", "格式")):
            self.assertIn(hint, row["errors"][0])
        self.error(400, "event-imports/preview", dict(csv=text.replace("发现时间", "完成时间")))
        self.assertEqual(self.call(self.base)["items"], [])
        same = self.preview("\n".join([header, with_time, self.first + ","]))
        self.assertEqual(same["duplicates"], 2)
        batch = self.call("event-imports/confirm", dict(csv=text, version=report["version"]))
        first, second = batch["rows"]
        self.assertEqual(first["foundAt"], report["rows"][0]["foundAt"])
        self.assertEqual(self.call("events/" + first["eventId"])["foundAt"], first["foundAt"])
        self.assertNotIn("foundAt", second)
        self.assertNotIn("foundAt", self.call("events/" + second["eventId"]))
        self.assertEqual(self.call(self.base + "/" + batch["id"]), batch)
        self.assertEqual(self.preview(self.csv)["duplicates"], 2)

    def test_template_and_previews_are_separate_and_read_only(self):
        name, mime, text = self.call("event-imports/template")
        self.assertEqual((name, mime), ("不安全事件虚构样表.csv", "text/csv"))
        self.assertEqual(self.header, "\ufeff项目部,事件类型,发生时间,事件描述")
        self.assertTrue(all("虚构" in line for line in text.splitlines()[1:]))
        changes = self.db.total_changes
        result = self.preview(text.removeprefix("\ufeff"))
        self.assertEqual((result["total"], result["valid"], result["duplicates"]), (2, 2, 0))
        self.assertEqual(result["rows"][0]["occurredAt"], "2026-11-23T08:15:00+08:00")
        self.assertEqual(result["rows"][0]["type"], "equipment")
        self.assertEqual(self.call(self.base)["items"], [])
        tool_csv = self.call("imports/template")[2]
        tool_version = self.call("imports/preview", dict(csv=tool_csv))["version"]
        self.error(400, "imports/preview", dict(csv=text))
        self.error(400, "event-imports/preview", dict(csv=tool_csv))
        self.error(409, "event-imports/confirm", dict(csv=text, version=tool_version))
        for bad in ("", self.header, self.header + "\n" + (self.first + "\n") * 101,
                    self.header + "\n" + "虚" * 8192, self.header + '\n"虚构',
                    self.header + ",状态,完成时间,历史\n" + self.first + ",closed,2026-11-30,[]"):
            self.error(400, "event-imports/preview", dict(csv=bad))
        for extra in (dict(stationId="S2"), dict(status="closed"), dict(completedAt=None), dict(history=[])):
            self.error(400, "event-imports/confirm", dict(self.confirmation(), **extra))
        self.assertEqual(self.db.total_changes, changes)

    def test_normalized_duplicates_and_physical_line_errors(self):
        duplicate = ' 示例组（虚构） ,未遂,2026-11-10 11:30,"示例,记录\n第二行（虚构）"'
        rows = [
            self.header, duplicate, "", duplicate.replace(" 11:30", "T11:30:00+08:00").strip(),
            "示例一部（虚构）,环境,2026-11-09 08:00,资料室地面出现水迹（虚构）",
            self.first.replace("设备", "未知"), self.first.replace("11-23", "02-29"),
            self.first.replace("2026", "2027"), self.first.split(",", 1)[1],
            self.first + ",closed", self.first[self.first.index(","):],
            self.first.rsplit(",", 1)[0] + ", ", self.first + "例" * 1000,
            self.second,
        ]
        text = "\n".join(rows)
        result = self.preview(text)
        self.assertEqual((result["valid"], result["invalid"], result["duplicates"]), (1, 11, 3))
        self.assertIsNone(result["version"])
        self.assertEqual([r["line"] for r in result["rows"]], [2, 5, *range(7, 17)])
        for row, hint in zip(result["rows"], ["第 5 行", "第 2 行", "本站", "类型", "时间无效",
                                              "当前时间", "列", "列", "项目部", "描述", "1000"]):
            self.assertIn(hint, " ".join(row["errors"]))
        self.assertEqual(result["rows"][-1]["errors"], [])
        self.error(400, "event-imports/confirm", dict(csv=text, version=None))
        self.error(409, "event-imports/confirm", dict(csv=text, version=self.confirmation()["version"]))
        self.assertEqual(len(self.call("events")["items"]), 3)
        self.assertEqual(self.call(self.base)["items"], [])

    def test_recheck_manual_registration_and_station_local_match(self):
        # 同一事件已在另一站登记，本站仍允许新增。
        other = "示例二部（虚构）,环境,2026-11-09 08:00,资料室地面出现水迹（虚构）"
        self.assertEqual(self.preview(self.header + "\n" + other)["valid"], 1)
        body = self.confirmation()
        self.error(409, "event-imports/confirm", dict(body, csv=self.csv + "\n"))
        self.call("events", dict(project="示例一部（虚构）", type="environment",
                                 occurredAt="2026-11-24T09:30", description="档案室墙角有水迹（虚构）"))
        self.error(409, "event-imports/confirm", body)
        self.assertEqual(self.preview(self.csv)["duplicates"], 1)
        self.assertEqual(len(self.call("events")["items"]), 4)
        self.assertEqual(self.call(self.base)["items"], [])
        for changed in (self.second.replace("一部", "二部"), self.second.replace("环境", "其他"),
                        self.second.replace("09:30", "09:31"), self.second + "补记"):
            self.assertEqual(self.preview(self.header + "\n" + changed)["valid"], 1)

    def test_full_batch_uses_event_filters_and_all_types(self):
        types = [("人身", "person"), ("设备", "equipment"), ("火灾", "fire"),
                 ("环境", "environment"), ("未遂", "nearMiss"), ("其他", "other")]
        entries = [f'演示组（虚构）,{types[n % 6][0]},2026-10-01 11:00,"记录 {n},首段\n末行（虚构）"'
                   for n in range(100)]
        text = "\n".join([self.header, *entries])
        batch = self.call("event-imports/confirm", dict(csv=text, version=self.preview(text)["version"]))
        self.assertEqual(len({row["eventId"] for row in batch["rows"]}), 100)
        self.assertEqual(batch["rows"][-1]["line"], 200)
        for index, (_, code) in enumerate(types):
            query = dict(month=["2026-10"], status=["reported"], project=["演示组（虚构）"],
                         type=[code], q=["末行"])
            items = equipment.handle(self.db, "GET", "S1", ["events"], query, "reviewer", {})["items"]
            self.assertCountEqual([row["id"] for row in items],
                                  [row["eventId"] for row in batch["rows"][index::6]])
            self.assertTrue(all(not row["actions"] and row["completedAt"] is None for row in items))

    def test_initial_history_and_independent_persistent_snapshots(self):
        tool_csv = self.call("imports/template")[2]
        version = self.call("imports/preview", dict(csv=tool_csv))["version"]
        tools = self.call("imports/confirm", dict(csv=tool_csv, version=version))
        with patch.object(equipment, "now", return_value="2026-12-12T11:01:02+08:00"):
            body = self.confirmation()
        batch = self.call("event-imports/confirm", body)
        self.assertEqual((batch["total"], batch["imported"]), (2, 2))
        self.assertEqual(batch["at"], "2026-12-12T12:00:00+08:00")
        self.assertEqual([row["line"] for row in batch["rows"]], [2, 3])
        for row in batch["rows"]:
            entry = self.call("events/" + row["eventId"])
            self.assertEqual((entry["version"], entry["completedAt"], entry["status"], entry["actions"]),
                             (1, None, "reported", ["analyze"]))
            self.assertEqual(entry["history"], [dict(version=1, action="report", role="operator",
                                                     status="reported", at=batch["at"], note=row["description"])])
            self.assertEqual({k: entry[k] for k in row if k not in ("eventId", "line")},
                             {k: row[k] for k in row if k not in ("eventId", "line")})
        event = "events/" + batch["rows"][0]["eventId"]
        action = dict(version=1, action="analyze", note="虚构分析记录")
        self.call(event + "/actions", action)
        self.error(409, event + "/actions", action)
        self.error(409, "event-imports/confirm", body)
        self.assertEqual(self.preview(self.csv)["duplicates"], 2)
        self.db.commit()
        equipment.initialize(self.db)
        self.assertEqual(self.call(event)["status"], "analyzed")
        for base, saved, unrelated in (("event-imports", batch, tools), ("imports", tools, batch)):
            self.assertEqual(self.call(base + "/" + saved["id"], role="reviewer"), saved)
            summary = self.call(base, role="manager")["items"]
            self.assertEqual(summary, [{k: v for k, v in saved.items() if k != "rows"}])
            self.error(404, base + "/" + unrelated["id"])
            self.error(404, base + "/" + saved["id"], role="manager", sid="S2")

    def test_failed_batch_rolls_back_and_role_checks_first(self):
        body = self.confirmation()
        for role in ("reviewer", "manager"):
            self.error(403, "event-imports/preview", dict(csv=self.csv), role)
            self.error(403, "event-imports/confirm", body, role)
        self.error(403, "event-imports/confirm", body, sid="S2")
        self.db.execute("""CREATE TEMP TRIGGER simulate_failure BEFORE INSERT ON equipment_records
                           WHEN NEW.kind='event-imports' BEGIN SELECT RAISE(ABORT,'模拟批次写入失败'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.call("event-imports/confirm", body)
        self.assertEqual(len(self.call("events")["items"]), 3)
        self.assertEqual(self.call(self.base)["items"], [])
