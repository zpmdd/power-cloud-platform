"""用独立内存库和虚构业务记录核对周月报、下钻及 CSV。"""
import csv
import io
import sqlite3
import unittest
from collections import Counter
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

import domain
from modules import equipment, safety, standards, tickets
from server import route


class ReportTest(unittest.TestCase):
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

    def test_old_database_without_external_tables_stays_readonly(self):
        self.db.execute("PRAGMA query_only=ON")
        self.assertEqual(self.get("overview?from=2026-11-01&to=2026-11-30"), {
            "stationId": "S1", "from": "2026-11-01", "to": "2026-11-30",
            "events": [], "tickets": [], "inspections": []})
        self.assertEqual(self.get("stats?month=2026-11")["inspectionCount"], 1)
        counts, _ = self.exported("month=2026-11")
        self.assertEqual((counts["安全生产检查"], counts["巡检派发"]), (1, 0))
        counts, rows = self.exported("month=2025-01")
        self.assertEqual((len(counts), sum(counts.values()), rows), (11, 0, []))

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
