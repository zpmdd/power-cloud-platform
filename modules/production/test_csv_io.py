"""虚构生产方案清单及直接下达 CSV 的独立库测试。"""
import csv
import io
import json
import sqlite3
import unittest
from urllib.parse import parse_qs, urlsplit

from domain import Problem
from modules import production


IMPORT = "dispatch/import"
EXPORT = "plans/export"
HEADER = "电站编号,生产方案编号,方案版本,计划开始日期,计划结束日期\n"
ROW = "S1,S1-PP1,1,2026-11-01,2026-11-30"


class ProductionCsvTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("BEGIN IMMEDIATE")
        production.initialize(self.db)

    def call(self, path, body=None, role="operator", sid="S1", method=None):
        url = urlsplit(path)
        query = parse_qs(url.query, keep_blank_values=True)
        tail = url.path.split("/") if url.path else []
        return production.handle(self.db, method or ("GET" if body is None else "POST"),
                                 sid, tail, query, role, body or {})

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertTrue(str(caught.exception).strip())
        return str(caught.exception)

    def preview(self, text):
        changes = self.db.total_changes
        result = self.call(IMPORT, dict(csv=text, preview=True))
        self.assertNotIn("tasks", result)
        self.assertEqual(changes, self.db.total_changes)
        return result

    def confirmation(self, text):
        preview = self.preview(text)
        self.assertEqual(preview["invalid"], 0)
        return dict(csv=text, preview=False, previewId=preview["previewId"], requestId="sample-import")

    def revise(self, key="S1-PP2", version=1, **change):
        plan = self.call("plans/" + key)
        fields = {k: plan[k] for k in ("name", "title", "category", "cycle", "months", "items")}
        fields.update(change)
        return self.call("plans/" + key, dict(fields, version=version, reason="虚构修订"), method="PUT")

    def test_sample_preview_direct_dispatch_and_original_retry(self):
        name, mime, text = self.call(IMPORT)
        self.assertEqual(name, "生产任务直接下达虚构样表-S1.csv")
        self.assertEqual(mime, "text/csv")
        self.assertTrue(text.replace("\r\n", "\n").startswith("\ufeff" + HEADER))
        data = self.confirmation(text)
        self.assertEqual(self.call("tasks"), [])
        result = self.call(IMPORT, data)
        self.assertEqual(set(result), {"tasks"})
        tasks = result["tasks"]
        self.assertEqual([t["planId"] for t in tasks], ["S1-PP1", "S1-PP2"])
        for task in tasks:
            self.assertEqual((task["status"], task["version"], task["planVersion"]), ("assigned", 1, 1))
            self.assertEqual(self.call("tasks/" + task["id"]), task)
            self.assertNotIn("approvalRequestId", task)
        self.assertEqual(self.call("requests"), [])
        self.revise(title="更新后标题（虚构）")
        production.initialize(self.db)
        changes = self.db.total_changes
        self.assertEqual(self.call(IMPORT, data), result)
        self.assertEqual(changes, self.db.total_changes)
        self.assertEqual(self.call("tasks"), tasks[::-1])
        saved = self.db.execute("SELECT payload FROM production_dispatch_requests").fetchall()
        self.assertEqual(len(saved), 1)
        self.assertNotIn("S1-PP1", saved[0][0])

    def test_line_errors_cover_duplicates_scope_version_dates_and_missing_cells(self):
        rows = [ROW, ROW.replace("S1,S1", "S2,S2"), ROW.replace("S1-PP1", "S2-PP1"),
                ROW.replace(",1,", ",8,"), ROW.replace(",1,", ",0,").replace("-30", "-22"),
                ROW.replace("11-01", "02-29"), ROW.replace("11-30", "10-30"),
                ROW.replace("PP1", "PP2").replace("11-", "10-"), ROW[:-10], "S1,short",
                ROW.replace(",1,", ",1.0,").replace("-30", "-25"), ",,,,", ROW.replace("-30", "-29")]
        report = self.preview(HEADER + "\n".join(rows))
        self.assertEqual((report["total"], report["valid"], report["invalid"], report["duplicates"]),
                         (13, 1, 12, 2))
        self.assertIsNone(report["previewId"])
        self.assertEqual([r["line"] for r in report["rows"]], list(range(2, 15)))
        for row, hint in zip(report["rows"], ("第 5 行", "电站", "本站", "已变更", "正整数",
                                              "日期", "早于", "执行月份", "日期", "列", "正整数", "编号")):
            self.assertIn(hint, " ".join(row["errors"]))
        self.assertIn("第 2 行", " ".join(report["rows"][3]["errors"]))
        for row in report["rows"][1:3]:
            self.assertEqual((row["planName"], row["title"], row["currentVersion"]), ("", "", None))
        self.assertEqual(report["rows"][-1]["errors"], [])
        self.assertEqual(self.call("tasks"), [])

    def test_empty_malformed_wrong_template_and_exact_size_limits(self):
        for text in ("", " ", None, HEADER, "电站编号,巡检方案\nS1,虚构", self.call(EXPORT)[2],
                     HEADER + '"未闭合', HEADER + ROW + "\0", HEADER + "\ufffd", HEADER + "\ud800"):
            self.reject(400, IMPORT, dict(csv=text, preview=True))
        twenty = HEADER + "\n".join(ROW.replace("-01,", f"-{i:02},") for i in range(1, 21))
        self.assertEqual(self.preview(twenty)["valid"], 20)
        self.reject(400, IMPORT, dict(csv=twenty + "\n" + ROW, preview=True))
        text = "\ufeff" + HEADER + ROW
        text += " " * (16384 - len(text.encode()))
        self.assertEqual(self.preview(text)["valid"], 1)
        self.reject(400, IMPORT, dict(csv=text + " ", preview=True))
        self.assertEqual(len(self.call(IMPORT, self.confirmation(twenty))["tasks"]), 20)

    def test_confirmation_rechecks_plan_version_and_sample_follows_revision(self):
        data = self.confirmation(self.call(IMPORT)[2])
        self.revise(months=[2], title="二月活动（虚构）")
        message = self.reject(409, IMPORT, data)
        self.assertIn("第 3 行", message)
        self.assertIn("重新预检", message)
        stale = self.preview(data["csv"])
        self.assertIsNone(stale["previewId"])
        self.assertEqual(stale["rows"][1]["currentVersion"], 2)
        self.assertEqual(self.call("tasks"), [])
        fresh = self.call(IMPORT)[2]
        self.assertIn("S1,S1-PP2,2,2026-02-01,2026-02-28", fresh)
        tasks = self.call(IMPORT, self.confirmation(fresh))["tasks"]
        self.assertEqual((tasks[1]["planVersion"], tasks[1]["title"]), (2, "二月活动（虚构）"))

    def test_file_and_request_binding_includes_manual_dispatch_namespace(self):
        data = self.confirmation(HEADER + ROW)
        other = self.confirmation(HEADER + ROW.replace("-30", "-28"))
        for bad in ({"preview": False, "csv": data["csv"]}, dict(data, preview=1),
                    dict(data, previewId=None), dict(data, requestId=" "), dict(data, requestId="x" * 129),
                    dict(data, requestId=None), dict(data, extra=False), dict(data, preview=True)):
            self.reject(400, IMPORT, bad)
        self.reject(409, IMPORT, dict(data, csv=other["csv"]))
        self.reject(409, IMPORT, dict(data, previewId="changed"))
        original = self.call(IMPORT, data)
        self.reject(409, IMPORT, other)
        order = dict(planId="S1-PP1", planVersion=1, startDate="2026-11-01", endDate="2026-11-30")
        manual = dict(items=[order], preview=False, requestId=data["requestId"])
        self.reject(409, "dispatch", manual)
        self.reject(409, "tasks", dict(order, requestId=data["requestId"]))
        self.assertEqual(self.call("tasks"), original["tasks"])
        self.call("dispatch", dict(manual, requestId="manual"))
        self.reject(409, IMPORT, dict(data, requestId="manual"))

    def test_second_insert_failure_rolls_back_inside_caller_transaction(self):
        data = self.confirmation(self.call(IMPORT)[2])
        self.db.execute("""
            CREATE TEMP TRIGGER fail_second BEFORE INSERT ON production_tasks
            WHEN NEW.planId='S1-PP2' BEGIN SELECT RAISE(ABORT,'虚构故障'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.call(IMPORT, data)
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(self.call("tasks"), [])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM production_dispatch_requests").fetchone()[0], 0)
        self.db.execute("DROP TRIGGER fail_second")
        self.assertEqual(len(self.call(IMPORT, data)["tasks"]), 2)
        self.db.rollback()
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM sqlite_master").fetchone()[0], 0)

    def test_second_station_sample_name_and_rows(self):
        # 第二站只允许管理者查阅方案，单独核对样表生成，不放开下载权限。
        self.reject(403, IMPORT, role="manager", sid="S2")
        catalog = production.handle(self.db, "GET", "S2", [], {}, "manager", {})
        name, mime, text = production.csv_io.sample("S2", catalog["plans"])
        self.assertEqual((name, mime), ("生产任务直接下达虚构样表-S2.csv", "text/csv"))
        self.assertTrue(text.replace("\r\n", "\n").startswith("\ufeff" + HEADER))
        rows = list(csv.reader(io.StringIO(text[1:])))
        self.assertEqual([row[:2] for row in rows[1:]], [["S2", "S2-PP1"], ["S2", "S2-PP2"]])

    def test_permissions_queries_and_empty_station(self):
        data = self.confirmation(HEADER + ROW)
        for body in (None, dict(csv=data["csv"], preview=True), data):
            for role in ("reviewer", "manager"):
                self.reject(403, IMPORT, body, role)
            self.reject(403, IMPORT, body, sid="S2")
            self.reject(400, IMPORT + "?extra=1", body)
        self.reject(405, IMPORT, data, method="PUT")
        self.reject(405, EXPORT, {})
        self.reject(403, EXPORT, sid="S2")
        name, _, other = self.call(EXPORT, role="manager", sid="S2")
        self.assertEqual(name, "生产方案清单-S2（虚构）.csv")
        self.assertIn("S2-PP1", other)
        self.assertNotIn("S1-PP1", other)
        for suffix in ("?year=2026", "?q=", "?q=1&q=2", "?category=培训&category=培训"):
            self.reject(400, EXPORT + suffix)
        self.db.execute("DELETE FROM production_plan_revisions WHERE stationId='S1'")
        self.db.execute("DELETE FROM production_plans WHERE stationId='S1'")
        self.reject(404, IMPORT)
        self.assertEqual(len(self.call(EXPORT)[2].splitlines()), 1)

    def test_catalog_snapshot_preserves_queries_and_legacy_export(self):
        self.revise(description="虚构示例 %_ 资料")
        changes = self.db.total_changes
        overview = self.call("")
        token = overview["plansSnapshot"]
        self.assertRegex(token, r"^[0-9a-f]{64}$")
        self.assertEqual(overview["tasks"], [])
        self.assertEqual([p["version"] for p in overview["plans"]], [1, 2])
        self.assertNotIn("version", self.call("plans")[0])
        for role in ("operator", "reviewer", "manager"):
            self.assertEqual(self.call("", role=role)["plansSnapshot"], token)
            for query in ("", "q=月度", "q=汇总", "q=%25_", "category=培训",
                          "q= 资料 &category= 培训 ", "q=没有匹配的虚构说明"):
                with self.subTest(role=role, query=query):
                    legacy = self.call(EXPORT + "?" + query, role=role)
                    checked = self.call(EXPORT + "?snapshot=" + token + "&" + query, role=role)
                    self.assertEqual(checked, legacy)
        self.assertEqual(self.db.total_changes, changes)

    def test_catalog_snapshot_scope_format_and_empty_stations(self):
        first = self.call("")["plansSnapshot"]
        path = EXPORT + "?snapshot=" + first
        for bad in ("", " ", "a" * 63, "a" * 65, "A" * 64, "g" * 64, first + "&snapshot=" + first):
            self.reject(400, EXPORT + "?snapshot=" + bad)
        for suffix in ("&q=", "&category= ", "&q=a&q=b", "&unknown=1"):
            self.reject(400, path + suffix)
        self.reject(400, "plans?snapshot=" + first)
        self.reject(400, "?snapshot=" + first)
        self.reject(405, path, {})
        self.reject(403, path, sid="S2")
        self.reject(403, EXPORT + "?snapshot=bad", sid="S2", role="reviewer")
        self.assertIn("刷新", self.reject(409, path, sid="S2", role="manager"))
        self.db.execute("DELETE FROM production_plan_revisions")
        self.db.execute("DELETE FROM production_plans")
        empty = self.call("")["plansSnapshot"]
        self.assertNotEqual(empty, first)
        self.assertNotEqual(empty, self.call("", role="manager", sid="S2")["plansSnapshot"])
        self.reject(409, path)
        self.assertEqual(self.call(EXPORT + "?snapshot=" + empty), self.call(EXPORT))
        self.assertEqual(len(self.call(EXPORT)[2].splitlines()), 1)

    def test_catalog_snapshot_checks_entire_station_before_filtering(self):
        token = self.call("")["plansSnapshot"]
        query = EXPORT + "?category=资料整理&q=月度"
        original = self.call(query)
        other = self.call("", role="manager", sid="S2")["plansSnapshot"]
        self.revise(description="不在筛选内的虚构方案")
        self.assertEqual(self.call(query), original)
        self.reject(409, query + "&snapshot=" + token)
        self.assertEqual(self.call("", role="manager", sid="S2")["plansSnapshot"], other)
        token = self.call("")["plansSnapshot"]
        self.assertEqual(self.call(query + "&snapshot=" + token), original)
        self.revise("S1-PP1", category="虚构新类别")
        self.reject(409, query + "&snapshot=" + token)
        current = self.call("")["plansSnapshot"]
        self.assertEqual(len(self.call(query + "&snapshot=" + current)[2].splitlines()), 1)
        self.revise("S1-PP1", version=2, category="资料整理")
        self.reject(409, query + "&snapshot=" + current)
        self.reject(409, query + "&snapshot=" + token)

    def test_catalog_snapshot_tracks_equal_values_new_versions_and_reused_names(self):
        original = self.call("plans/S1-PP1")
        token = self.call("")["plansSnapshot"]
        query = EXPORT + "?q=" + original["name"]
        fields = {k: v for k, v in original.items() if k not in ("id", "stationId")}
        self.reject(409, "plans", fields)
        self.assertEqual(self.call("")["plansSnapshot"], token)
        self.revise("S1-PP1")
        self.assertEqual(self.call("plans/S1-PP1"), original)
        self.reject(409, query + "&snapshot=" + token)
        token = self.call("")["plansSnapshot"]
        self.revise("S1-PP1", version=2, name="重命名后的虚构计划")
        replacement = self.call("plans", fields)
        self.reject(409, query + "&snapshot=" + token)
        current = self.call("")["plansSnapshot"]
        rows = list(csv.reader(io.StringIO(self.call(query + "&snapshot=" + current)[2][1:])))
        self.assertEqual([r[1] for r in rows[1:]], [replacement["id"]])
        self.assertNotEqual(replacement["id"], original["id"])

    def test_catalog_snapshot_includes_contents_beyond_csv_and_revision_number(self):
        token = self.call("")["plansSnapshot"]
        original = self.call(EXPORT)
        # 模拟同版本存量方案修复执行项标签，CSV 中执行项数不变。
        items = self.call("plans/S1-PP1")["items"]
        items[0]["label"] = "虚构资料备注"
        self.db.execute("UPDATE production_plans SET items=? WHERE stationId='S1' AND id='S1-PP1'",
                        (json.dumps(items),))
        self.assertEqual(self.call(EXPORT), original)
        self.reject(409, EXPORT + "?snapshot=" + token)

    def test_catalog_snapshot_ignores_dispatch_approval_and_task_actions(self):
        token = self.call("")["plansSnapshot"]
        path = EXPORT + "?snapshot=" + token
        original = self.call(path)
        fields = dict(planId="S1-PP1", planVersion=1, startDate="2026-11-01", endDate="2026-11-30")
        self.call("dispatch", dict(items=[fields], preview=True))
        self.preview(self.call(IMPORT)[2])
        request = self.call("requests", dict(fields, note="虚构提请", requestId="example"))
        self.assertEqual(self.call(path), original)
        approval = self.call("requests/" + request["id"] + "/actions",
                             dict(action="approve", version=1, note=""), "reviewer")
        task = "tasks/" + approval["taskId"]
        self.assertEqual(self.call(path), original)
        self.call(task, dict(version=1, startDate="2026-11-02", endDate="2026-11-30", reason="虚构调期"),
                  method="PUT")
        self.assertEqual(self.call(path), original)
        self.call(task + "/actions", dict(action="submit", version=2, note="虚构填报", itemResults={"summary": "虚构填报"}))
        self.assertEqual(self.call(path), original)
        self.call(task + "/actions", dict(action="archive", version=3), "reviewer")
        self.assertEqual(self.call("")["plansSnapshot"], token)
        self.assertEqual(self.call(path), original)

    def test_description_filter_export_and_csv_version_conflict(self):
        original = self.call(IMPORT)[2]
        stale = self.confirmation(original)
        desc = '=虚构,"单独说明"\n七月回看'
        plan = self.revise(description=desc)
        self.reject(409, IMPORT, stale)
        self.assertEqual(self.call("tasks"), [])
        hits = self.call("plans?q=单独说明&category=培训")
        self.assertEqual([(p["id"], p["description"]) for p in hits], [("S1-PP2", desc)])
        self.assertEqual(self.call("plans?q=单独说明&category=资料整理"), [])
        self.assertEqual(self.call("plans?q=单独说明", role="manager", sid="S2"), [])
        text = self.call(EXPORT + "?q=单独说明&category=培训", role="reviewer")[2]
        header, row = csv.reader(io.StringIO(text[1:]))
        self.assertEqual(header[-1], "方案说明")
        self.assertEqual(row[1], plan["id"])
        self.assertEqual(row[7:], ["2", "2", "'" + desc])
        updated = self.call(IMPORT)[2]
        self.assertEqual(updated, original.replace("S1-PP2,1,", "S1-PP2,2,"))
        confirmation = self.confirmation(updated)
        issued = self.call(IMPORT, confirmation)
        self.assertEqual(issued["tasks"][1]["description"], desc)
        self.revise(version=2, description="替换说明（虚构）")
        self.assertEqual(self.call("plans?q=单独说明"), [])
        self.assertEqual(len(self.call(EXPORT + "?q=单独说明")[2].splitlines()), 1)
        self.assertEqual(self.call(IMPORT, confirmation), issued)
        self.assertEqual(self.call("tasks/" + issued["tasks"][1]["id"])["description"], desc)

    def test_export_filters_version_item_count_and_safe_cells(self):
        def download(query="", role="operator", sid="S1"):
            name, mime, text = self.call(EXPORT + query, role=role, sid=sid)
            self.assertEqual(name, f"生产方案清单-{sid}（虚构）.csv")
            self.assertEqual(mime, "text/csv")
            self.assertTrue(text.startswith("\ufeff"))
            return list(csv.reader(io.StringIO(text[1:])))

        old = self.call("plans")
        self.assertNotIn("version", old[0])
        all_plans = download()
        self.assertEqual(all_plans[0][:9], "电站编号,生产方案编号,方案名称,任务标题,类别,执行周期,执行月份,方案版本,执行项数".split(","))
        self.assertEqual(all_plans[0][9:], ["方案说明"])
        self.assertEqual([row[1] for row in all_plans[1:]], [p["id"] for p in old])
        self.assertEqual(download("?q=培训&category=培训", "reviewer"), [all_plans[0], all_plans[2]])
        self.assertEqual(download("?q=汇总", "manager"), all_plans[:2])
        self.assertEqual(download("?q=培训&category=资料整理"), all_plans[:1])
        self.assertEqual(download("?q=培训&category=资料整理", "manager", "S2"), all_plans[:1])
        self.revise(name='=虚构,"计划"', title="+虚构\n标题", category="-类别", cycle="@季度")
        revision = download("?q=虚构&category=-类别")[1]
        self.assertEqual(revision[2:6], ["'=虚构,\"计划\"", "'+虚构\n标题", "'-类别", "'@季度"])
        self.assertEqual(revision[6:], ["2、5、8、11", "2", "2", ""])
        self.assertNotIn("attendees", str(revision))
        self.assertNotIn("虚构修订", str(revision))
