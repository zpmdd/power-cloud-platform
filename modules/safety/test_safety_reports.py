"""用独立内存库和虚构业务记录核对周月报、下钻及 CSV。"""
import csv
import io
import json
import sqlite3
import unittest
from collections import Counter
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

import domain
from modules import equipment, safety, standards, tickets
from server import route


class ReportFixture(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        safety.initialize(self.db)

    def sources(self):
        domain.initialize(self.db)
        for module in (equipment, tickets):
            module.initialize(self.db)

    def get(self, path, sid="S1", role="operator"):
        url = urlsplit(path)
        return safety.handle(self.db, "GET", sid, url.path.split("/"),
                             parse_qs(url.query, keep_blank_values=True), role, {})

    def event(self, when):
        body = dict(description="标识登记（虚构）", project="示例一部（虚构）",
                    type="other", occurredAt=when)
        with patch.object(equipment, "now", return_value="2026-12-08T08:00:00+08:00"):
            return equipment.handle(self.db, "POST", "S1", ["events"], {}, "operator", body)

    def exported(self, query, sid="S1", role="operator"):
        name, mime, contents = self.get("export?" + query, sid, role)
        self.assertTrue(name.startswith(sid + "-safety-") and name.endswith(".csv"))
        self.assertEqual(mime, "text/csv")
        self.assertTrue(contents.startswith("\ufeff"))
        rows = list(csv.DictReader(io.StringIO(contents[1:], newline="")))
        self.assertTrue(all(None not in row and row["站点（虚构样例）"] == sid for row in rows))
        counts = {row["指标"]: int(row["数量"]) for row in rows if row["行类型"] == "汇总"}
        details = [row for row in rows if row["行类型"] == "明细"]
        actual = Counter(row["指标"] for row in details)
        self.assertEqual(counts, {metric: actual[metric] for metric in counts})
        self.assertTrue(set(actual) <= counts.keys())
        return counts, details


class ReportTest(ReportFixture):
    def test_old_database_without_external_tables_stays_readonly(self):
        self.db.execute("PRAGMA query_only=ON")
        path = "overview?from=2026-11-01&to=2026-11-30"
        self.assertEqual(self.get(path), {
            "stationId": "S1", "from": "2026-11-01", "to": "2026-11-30",
            "events": [], "tickets": [], "inspections": []})
        self.assertEqual(self.get(path + "&includeTicketDetails=1"), self.get(path))
        self.assertEqual(self.get("stats?month=2026-11")["inspectionCount"], 1)
        counts, _ = self.exported("month=2026-11")
        self.assertEqual((counts["安全生产检查"], counts["巡检派发"]), (1, 0))
        counts, rows = self.exported("month=2025-01")
        self.assertEqual((len(counts), sum(counts.values()), rows), (11, 0, []))
        self.assertEqual(self.exported("month=2025-01&includeTicketDetails=1"), (counts, []))

    def test_ticket_details_extend_only_archived_rows_in_range(self):
        self.sources()
        self.db.execute("PRAGMA query_only=ON")
        for sid, role in (("S1", "operator"), ("S1", "reviewer"), ("S2", "manager")):
            for start, end in (("2026-11-01", "2026-11-30"), ("2026-11-30", "2026-12-06"),
                               ("2026-12-18", "2026-12-18"), ("2025-02-01", "2025-02-28")):
                path = f"overview?from={start}&to={end}"
                original = self.get(path, sid, role)
                self.assertEqual(self.get(path + "&includeTicketDetails=0", sid, role), original)
                enhanced = self.get(path + "&includeTicketDetails=1", sid, role)
                archived = tickets.handle(self.db, "GET", sid, [],
                                          {"startDate": [start], "endDate": [end]}, role, {})
                expected = [dict(id=t["id"], type=t["type"], title=t["title"], date=t["archivedOn"],
                                 status=t["status"], project=t["project"], completedAt=t["completedAt"])
                            for t in archived]
                self.assertEqual(enhanced, dict(original, tickets=expected))
                self.assertEqual(original["tickets"], [
                    {key: r[key] for key in ("id", "type", "title", "date")} for r in expected])
        week = self.get("overview?from=2026-11-30&to=2026-12-06&includeTicketDetails=1")["tickets"]
        self.assertEqual([(t["id"], t["status"], t["completedAt"]) for t in week],
                         [("S1-W-20261205", "voided", None)])
        day = self.get("overview?from=2026-12-18&to=2026-12-18&includeTicketDetails=1")["tickets"]
        self.assertEqual((day[0]["id"], day[0]["date"], day[0]["completedAt"]),
                         ("S1-O-20261218", "2026-12-18", "2026-11-30T23:59:59+08:00"))
        self.assertEqual(self.get("overview?from=2026-11-01&to=2026-11-01&includeTicketDetails=1",
                                  "S2", "manager")["tickets"], [])

    def test_ticket_read_is_scoped_and_skipped_for_project_or_missing_table(self):
        with patch.object(tickets, "archived_between", wraps=tickets.archived_between) as read:
            self.get("overview?from=2026-11-30&to=2026-12-06&includeTicketDetails=1")
            tickets.initialize(self.db)
            self.get("export?week=2026-W49&project=示例一部（虚构）&includeTicketDetails=1")
            read.assert_not_called()
            self.get("export?week=2026-W49&includeTicketDetails=1", "S2", "manager")
            read.assert_called_once_with(self.db, "S2", "2026-11-30", "2026-12-06")

    def test_ticket_csv_preserves_legacy_columns_scope_and_totals(self):
        self.sources()
        self.db.execute("PRAGMA query_only=ON")
        for query in ("week=2026-W49", "month=2026-11", "month=2026-12", "month=2025-01"):
            path = "export?" + query
            legacy = self.get(path)
            self.assertEqual(legacy, self.get(path + "&includeTicketDetails=0"))
            original = list(csv.reader(io.StringIO(legacy[2][1:], newline="")))
            extra = self.get(path + "&includeTicketDetails=1")
            self.assertEqual(legacy[:2], extra[:2])
            extended = list(csv.reader(io.StringIO(extra[2][1:], newline="")))
            self.assertEqual(len(original), len(extended))
            self.assertEqual(len(original[0]), 16)
            self.assertEqual(extended[0], original[0] + ["票据完成时间（东八区）"])
            stats = self.get("stats?" + query)
            overview = self.get("overview?" + urlencode({
                "from": stats["startDate"], "to": stats["endDate"], "includeTicketDetails": 1}))
            tickets_by_id = {t["id"]: t for t in overview["tickets"]}
            for old, new in zip(original[1:], extended[1:]):
                self.assertEqual(len(new), 17)
                if old[6] != "明细" or old[7] not in ("工作票档案", "操作票档案"):
                    self.assertEqual(new, old + [""])
                    continue
                item = tickets_by_id.pop(new[11])
                self.assertEqual(new[:13], old[:13])
                self.assertEqual(new[10], item["date"])
                self.assertEqual(old[13:], ["", "", "来源无项目部字段"])
                label = "已作废" if item["status"] == "voided" else "已归档"
                self.assertEqual(new[13:], [label, "", item["project"], item["completedAt"] or "未记录"])
            self.assertFalse(tickets_by_id)
            self.assertEqual(self.exported(query)[0], self.exported(query + "&includeTicketDetails=1")[0])
            selected = query + "&project=示例一部（虚构）"
            self.assertEqual(self.get("export?" + selected),
                             self.get("export?" + selected + "&includeTicketDetails=1"))
            self.assertEqual(len(self.exported(selected + "&includeTicketDetails=1")[0]), 7)

    def test_old_ticket_missing_fields_date_boundaries_and_order(self):
        tickets.initialize(self.db)
        self.db.execute("UPDATE tickets_archive SET title=? WHERE stationId='S1' AND id='S1-W-20261205'",
                        ("同号旧档（虚构）",))
        self.db.executemany("INSERT INTO tickets_archive (stationId,id,type,title,archivedOn) VALUES (?,?,?,?,?)", [
            ("S1", "fiction-before", "operation", "周前（虚构）", "2026-11-29"),
            ("S1", "fiction-first", "work", "周初（虚构）", "2026-11-30"),
            ("S1", "fiction-last-b", "operation", "周末乙（虚构）", "2026-12-06"),
            ("S1", "fiction-last-a", "operation", '=周末,"甲"\n（虚构）', "2026-12-06"),
            ("S1", "fiction-after", "work", "周后（虚构）", "2026-12-07"),
            ("S2", "fiction-first", "work", "其他站（虚构）", "2026-11-30"),
        ])
        before = self.db.total_changes
        self.db.row_factory = None
        self.db.execute("PRAGMA query_only=ON")
        data = self.get("overview?from=2026-11-30&to=2026-12-06&includeTicketDetails=1")["tickets"]
        self.assertEqual([t["id"] for t in data],
                         ["fiction-last-a", "fiction-last-b", "S1-W-20261205", "fiction-first"])
        self.assertEqual(data[-1]["title"], "周初（虚构）")
        self.assertTrue(all(t["status"] == "archived" and t["completedAt"] is None and
                            t["project"] is None for t in data))
        raw = self.get("export?week=2026-W49&includeTicketDetails=1")[2]
        rows = [row for row in csv.DictReader(io.StringIO(raw[1:], newline=""))
                if row["行类型"] == "明细" and row["指标"].endswith("票档案")]
        self.assertEqual(len(rows), 4)
        self.assertTrue(all(row["当前状态"] == "已归档" and row["记录项目部"] == "未记录" and
                            row["票据完成时间（东八区）"] == "未记录" for row in rows))
        self.assertIn("'" + data[0]["title"], [r["标题"] for r in rows])
        self.assertIsNone(self.db.row_factory)
        self.assertEqual(before, self.db.total_changes)

    def test_ticket_detail_option_only_on_overview_and_export(self):
        for path in ("overview?from=2026-11-01&to=2026-11-30", "export?week=2026-W49",
                     "export?month=2026-11&project=示例一部（虚构）"):
            for value in ("", "2", "true", "01", "%201", "0&includeTicketDetails=1"):
                with self.subTest(path=path, value=value), self.assertRaises(domain.Problem) as caught:
                    self.get(path + "&includeTicketDetails=" + value)
                self.assertEqual(caught.exception.status, 400)
                self.assertIn("票据详情", str(caught.exception))
        for path in ("stats?month=2026-11", "stats/details?metric=hazardCount",
                     "overview?from=2026-11-01&to=2026-11-30&project=示例一部（虚构）"):
            with self.assertRaises(domain.Problem) as caught:
                self.get(path + "&includeTicketDetails=1")
            self.assertEqual(caught.exception.status, 400)

    def test_full_station_month_and_project_boundaries(self):
        self.sources()
        query = "overview?from=2026-11-01&to=2026-11-30"
        self.db.execute("PRAGMA query_only=ON")
        for sid in ("S1", "S2"):
            data = self.get(query, sid, "manager")
            self.assertEqual(set(data), {"stationId", "from", "to", "events", "tickets",
                                         "inspections"})
            self.assertEqual(data["stationId"], sid)
            self.assertEqual([row["date"] for row in data["events"]],
                             ["2026-11-11", "2026-11-10", "2026-11-09"])
            self.assertEqual(set(data["events"][0]), {"id", "title", "date", "status"})
            self.assertEqual(set(data["tickets"][0]), {"id", "title", "date", "type"})
            self.assertEqual(Counter(row["type"] for row in data["tickets"]),
                             {"work": 2, "operation": 2})
            self.assertTrue(all(row["id"].startswith(sid + "-")
                                for row in data["tickets"] + data["events"]))
            counts, details = self.exported("month=2026-11", sid, "manager")
            self.assertEqual([counts[key] for key in ("不安全事件", "工作票档案", "操作票档案",
                                                      "巡检派发", "安全生产检查")], [3, 2, 2, 0, 1])
            self.assertTrue(all(row["编号"].startswith(sid + "-") for row in details))
            self.assertTrue(all(row["记录项目部"] == "来源无项目部字段" for row in details
                                if row["指标"].endswith("票档案")))
        counts, rows = self.exported(urlencode(dict(month="2026-11", project="示例一部（虚构）")))
        self.assertEqual(len(counts), 7)
        self.assertTrue({"不安全事件", "工作票档案", "操作票档案", "巡检派发"}.isdisjoint(counts))
        self.assertTrue(rows and all(row["记录项目部"] == "示例一部（虚构）" for row in rows))

    def test_cross_month_week_uses_occurrence_archive_and_dispatch_days(self):
        self.sources()
        self.event("2026-11-29T23:59:59")
        first = self.event("2026-11-30T00:00:00")
        last = self.event("2026-12-06T23:59:59")
        self.event("2026-12-07T00:00:00")
        with patch.object(domain, "now", return_value="2026-11-30T23:59:59+08:00"):
            task = domain.change_task(self.db, "S1", None, "operator", dict(planId="S1-P1"))
        with patch.object(domain, "now", return_value="2026-12-07T09:00:00+08:00"):
            domain.change_task(self.db, "S1", task["id"], "operator",
                               dict(action="submit", version=1, note="示例填报（虚构）"))
        self.db.execute("PRAGMA query_only=ON")
        data = self.get("overview?from=2026-11-30&to=2026-12-06")
        self.assertEqual([item["id"] for item in data["events"]], [last["id"], first["id"]])
        self.assertEqual([item["date"] for item in data["tickets"]], ["2026-12-05"])
        self.assertEqual(data["inspections"], [dict(id=task["id"], title=task["title"],
                                                    date="2026-11-30", status="submitted")])
        self.assertEqual(self.get("overview?from=2026-12-07&to=2026-12-07")["inspections"], [])
        self.assertEqual(self.get("overview?from=2026-11-30&to=2026-12-06",
                                  "S2", "manager")["inspections"], [])
        counts, items = self.exported("week=2026-W49")
        self.assertEqual([counts[key] for key in ("不安全事件", "工作票档案", "操作票档案",
                                                  "巡检派发", "安全生产检查")], [2, 1, 0, 1, 0])
        self.assertTrue(all(row["开始日期"] == "2026-11-30" and row["结束日期"] == "2026-12-06"
                            for row in items))

    def test_drill_down_and_export_reconcile_on_repeated_actions(self):
        path = ["hazards", "S1-H1", "actions"]
        for version, action in enumerate(("submit", "return", "submit", "archive"), 1):
            role = "operator" if action == "submit" else "reviewer"
            at = "2026-11-30T19:00:00+08:00" if version < 4 else "2026-12-01T00:00:00+08:00"
            with patch.object(safety, "now", return_value=at):
                safety.handle(self.db, "POST", "S1", path, {}, role,
                              dict(version=version, action=action, note="示例说明（虚构）"))
        self.db.execute("PRAGMA query_only=ON")
        for query in ("week=2026-W49", "month=2026-11", "month=2026-12",
                      "month=2026-12&project=其他项目（虚构）"):
            stats = self.get("stats?" + query)
            counts, _ = self.exported(query)
            for metric, (label, _) in safety.reports.METRICS.items():
                rows = self.get("stats/details?" + query + "&metric=" + metric)
                self.assertEqual(len(rows), stats[metric])
                self.assertEqual(len(rows), counts[label])
        rows = self.get("stats/details?week=2026-W49&metric=submissionCount")
        self.assertEqual([row["version"] for row in rows], [4, 2])
        self.assertEqual(rows[0], dict(id="S1-H1", kind="hazards", date="2026-11-30",
                                       title="标识字迹模糊（虚构）", project="示例一部（虚构）",
                                       status="archived", version=4))
        opening = self.get("stats/details?month=2026-12&metric=openAtStart")
        self.assertEqual(opening, self.get("stats/details?month=2026-11&metric=openAtEnd"))
        self.assertEqual(opening[0]["date"], "2026-11-03")
        self.assertEqual(self.get("stats/details?month=2026-12&metric=openAtEnd"), [])

    def test_versioned_patrol_uses_dispatch_not_planned_day(self):
        domain.initialize(self.db)
        standards.initialize(self.db)
        plan = route(self.db, "GET", urlsplit("/api/stations/S1/standards/plans/S1-P1"),
                     "operator", {})
        body = dict(planId="S1-P1", planVersion=plan["version"], plannedDate="2026-12-07")
        with patch.object(domain, "now", return_value="2026-11-30T12:00:00+08:00"):
            task = route(self.db, "POST", urlsplit("/api/stations/S1/tasks"), "operator", body)
        self.assertEqual(task["plannedDate"], body["plannedDate"])
        dispatch = self.get("overview?from=2026-11-30&to=2026-11-30")["inspections"]
        self.assertEqual([row["id"] for row in dispatch], [task["id"]])
        self.assertEqual(self.get("overview?from=2026-12-07&to=2026-12-07")["inspections"], [])

    def archived_patrol(self):
        # 最初的文字巡检单没有计划日期、方案版本、逐项答案或图片。
        with patch.object(domain, "now", return_value="2026-11-30T15:59:59Z"):
            task = domain.change_task(self.db, "S1", None, "operator", dict(planId="S1-P1"))
        with patch.object(domain, "now", return_value="2026-12-07T10:00:00+08:00"):
            for role, action in (("operator", "submit"), ("reviewer", "archive")):
                task = domain.change_task(self.db, "S1", task["id"], role,
                                          dict(action=action, version=task["version"], note="虚构核对"))
        return task

    def assert_patrol_conflict(self, *paths):
        before = self.db.total_changes
        for path in paths:
            with self.subTest(path=path):
                with self.assertRaises(domain.Problem) as error:
                    self.get(path)
                self.assertEqual(error.exception.status, 409)
                self.assertIn("巡检", str(error.exception))
                self.assertIn("流转", str(error.exception))
        self.assertEqual(self.db.total_changes, before)

    def test_undated_patrol_blocks_station_overview_but_not_independent_reports(self):
        self.sources()
        task = self.archived_patrol()
        with patch.object(domain, "now", return_value="2026-11-30T09:00:00+08:00"):
            domain.change_task(self.db, "S1", None, "operator", dict(planId="S1-P2"))
        overview = "overview?from=2026-11-30&to=2026-12-06"
        self.assertEqual(len(self.get(overview)["inspections"]), 2)
        self.assertEqual(self.exported("week=2026-W49")[0]["巡检派发"], 2)
        project = "project=示例一部（虚构）"
        token = self.get("stats?week=2026-W49&includeSnapshot=1")["snapshot"]
        selected = self.get("stats?week=2026-W49&includeSnapshot=1&" + project)["snapshot"]
        independent = ("stats?month=2026-11", "stats?week=2026-W49&" + project,
                       "stats?week=2026-W49&includeSnapshot=1&" + project,
                       f"export?week=2026-W49&{project}&snapshot={selected}",
                       "stats/details?month=2026-11&metric=hazardCount&" + project,
                       "export?month=2026-11&includeTicketDetails=1&" + project,
                       "export?week=2026-W49&" + project)
        baseline = [self.get(path) for path in independent]
        self.assertEqual(len(self.exported("month=2026-11&" + project)[0]), 7)
        other = self.get("export?month=2026-11", "S2", "manager")
        first, sent, archived = task.pop("history")
        for changes in ({}, dict(history=None), dict(history=[]), dict(history={}), dict(history=[None]),
                        dict(history=[sent, archived]), dict(history=[sent, first, archived]),
                        dict(history=[dict(first, role="reviewer"), sent, archived]),
                        dict(history=[dict(first, at=None), sent, archived]),
                        dict(history=[dict(first, at="日期不明"), sent, archived])):
            with self.subTest(changes=changes):
                original = json.dumps(dict(task, **changes))
                self.db.execute("UPDATE tasks SET data=? WHERE id=?", (original, task["id"]))
                self.assert_patrol_conflict(overview, overview + "&includeTicketDetails=1",
                                            "stats?week=2026-W49&includeSnapshot=1",
                                            "export?week=2026-W49&includeTicketDetails=1&snapshot=" + token,
                                            "export?week=2026-W49", "export?month=2026-11&includeTicketDetails=1",
                                            "overview?from=2026-12-07&to=2026-12-07", "export?month=2025-01")
                self.assertEqual([self.get(path) for path in independent], baseline)
                self.assertEqual(self.get(overview, "S2", "manager")["inspections"], [])
                self.assertEqual(self.get("export?month=2026-11", "S2", "manager"), other)
                self.assertEqual(self.db.execute("SELECT data FROM tasks WHERE id=?",
                                                 (task["id"],)).fetchone()[0], original)

        for unreadable in (None, "null", "[", "[]"):
            with self.subTest(data=unreadable):
                self.db.execute("UPDATE tasks SET data=? WHERE id=?", (unreadable, task["id"]))
                self.assert_patrol_conflict(overview, "export?month=2026-11", "stats?month=2026-11&includeSnapshot=1")
                self.assertEqual([self.get(path) for path in independent], baseline)

    def test_broken_patrol_flow_only_blocks_its_known_dispatch_period(self):
        self.sources()
        task = self.archived_patrol()
        with patch.object(domain, "now", return_value="2026-11-30T16:00:00Z"):
            next_month = domain.change_task(self.db, "S1", None, "operator", dict(planId="S1-P1"))
        first, sent, archived = task["history"]
        self.assertEqual(self.exported("week=2026-W49")[0]["巡检派发"], 2)
        self.assertEqual(self.exported("month=2026-11")[0]["巡检派发"], 1)
        december = self.get("export?month=2026-12")
        report = self.get("stats?month=2026-12&includeSnapshot=1")
        for changes in (dict(history=[first, archived]), dict(history=[first, None, archived]),
                        dict(history=[first, sent, dict(archived, action="return")]),
                        dict(version=4), dict(status="submitted")):
            with self.subTest(changes=changes):
                self.db.execute("UPDATE tasks SET data=? WHERE id=?", (json.dumps(dict(task, **changes)), task["id"]))
                self.assert_patrol_conflict("overview?from=2026-11-30&to=2026-11-30",
                                            "stats?month=2026-11&includeSnapshot=1",
                                            "export?month=2026-11", "export?week=2026-W49&includeTicketDetails=1")
                self.assertEqual(self.get("stats?month=2026-12&includeSnapshot=1"), report)
                result = self.get("overview?from=2026-12-01&to=2026-12-31&includeTicketDetails=1")
                self.assertEqual(result["inspections"], [dict(id=next_month["id"], title=next_month["title"],
                                                              date="2026-12-01", status="assigned")])
                self.assertEqual(self.get("export?month=2026-12"), december)
                self.assertEqual(self.exported("week=2026-W50")[0]["巡检派发"], 0)

    def test_project_absence_and_csv_text_handling(self):
        body = dict(location="示例区（虚构）", description='=标识,"示例"\n（虚构）',
                    owner="示例组（虚构）", foundDate="2024-12-30", dueDate="2025-01-05")
        safety.handle(self.db, "POST", "S1", ["hazards"], {}, "operator", body)
        safety.handle(self.db, "POST", "S1", ["hazards"], {}, "operator",
                      dict(body, project="＠示例（虚构）"))
        self.assertEqual(self.get("stats?week=2025-W01")["hazardCount"], 2)
        query = "week=2025-W01&project=＠示例（虚构）"
        self.assertEqual(self.get("stats?" + query)["hazardCount"], 1)
        counts, rows = self.exported("week=2025-W01")
        self.assertEqual(counts["发现隐患"], 2)
        self.assertEqual({row["记录项目部"] for row in rows}, {"未填项目部", "'＠示例（虚构）"})
        self.assertEqual({row["标题"] for row in rows}, {"'" + body["description"]})
        counts, rows = self.exported(query)
        self.assertEqual(counts["发现隐患"], 1)
        self.assertEqual({row["筛选项目部"] for row in rows}, {"'＠示例（虚构）"})

    def test_invalid_or_ambiguous_input(self):
        for path in ("overview", "overview?from=2026-11-30", "overview?to=2026-11-30",
                     "overview?from=&to=2026-12-01", "overview?from=2026-11-31&to=2026-12-01",
                     "overview?from=2026-12-02&to=2026-12-01",
                     "overview?from=2026-11-30&to=2026-12-01&from=2026-11-30",
                     "overview?from=2026-11-30&to=2026-12-01&project=示例（虚构）",
                     "stats/details", "stats/details?metric=work", "export?month=2026-13",
                     "export?month=2026-11&week=2026-W49", "export?project="):
            with self.subTest(path=path), self.assertRaises(domain.Problem) as exc:
                self.get(path)
            self.assertEqual(exc.exception.status, 400)
            self.assertTrue(str(exc.exception))

    def test_routes_honor_role_and_account_station_scope(self):
        for path in ("overview?from=2026-11-01&to=2026-11-30", "export?month=2026-11",
                     "overview?from=2026-11-01&to=2026-11-30&includeTicketDetails=1",
                     "export?month=2026-11&includeTicketDetails=1",
                     "stats/details?metric=hazardCount"):
            url = urlsplit("/api/stations/S2/safety/" + path)
            with self.assertRaises(domain.Problem) as exc:
                self.get(path, "S2", "reviewer")
            self.assertEqual(exc.exception.status, 403)
            with self.assertRaises(domain.Problem) as exc:
                route(self.db, "GET", url, "manager", {}, allowed_stations=["S1"])
            self.assertEqual(exc.exception.status, 403)
            self.assertEqual(route(self.db, "GET", url, "manager", {}, allowed_stations=["S2"]),
                             self.get(path, "S2", "manager"))
            with self.assertRaises(domain.Problem) as exc:
                route(self.db, "POST", url, "manager", {})
            self.assertEqual(exc.exception.status, 403)
