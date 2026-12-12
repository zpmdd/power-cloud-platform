"""使用独立内存库和虚构任务，动作由现有巡检流程产生。"""
import json
import sqlite3
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import domain
from modules import inspections


class InspectionsTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        domain.initialize(self.db)
        inspections.initialize(self.db)

    def assign(self, plan="S1-P1", at="2026-11-30T23:59:59+08:00"):
        with patch("domain.now", return_value=at):
            return domain.change_task(self.db, plan.split("-")[0], None, "operator",
                                      {"planId": plan})

    def act(self, task, action):
        role = "operator" if action == "submit" else "reviewer"
        body = dict(action=action, version=task["version"], note=f"虚构记录 {task['version']}")
        with patch("domain.now", return_value="2026-12-01T00:01:00+08:00"):
            return domain.change_task(self.db, task["stationId"], task["id"], role, body)

    def request(self, path="", sid="S1", role="operator", method="GET"):
        url = urlsplit(path)
        tail = url.path.split("/") if url.path else []
        query = parse_qs(url.query, keep_blank_values=True)
        result = inspections.handle(self.db, method, sid, tail, query, role, {})
        json.dumps(result, allow_nan=False)
        return result

    def rejected(self, status, path="", **options):
        with self.assertRaises(domain.Problem) as caught:
            self.request(path, **options)
        self.assertEqual(caught.exception.status, status)

    def test_read_only_even_on_reinitialization(self):
        task = self.assign()
        before = self.db.total_changes
        self.db.execute("PRAGMA query_only=ON")
        inspections.initialize(self.db)
        inspections.initialize(self.db)
        for path in ("", "report", task["id"] + "/history"):
            self.request(path)
        self.assertEqual(self.db.total_changes, before)
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(self.request()["items"], [])

    def test_two_returns_resubmission_and_archive(self):
        task = self.assign()
        for action, status, returns in (
                ("submit", "submitted", 0), ("return", "returned", 1),
                ("submit", "submitted", 1), ("return", "returned", 2),
                ("submit", "submitted", 2), ("archive", "archived", 2)):
            task = self.act(task, action)
            summary = self.request("?month=2026-11")["summary"]
            self.assertEqual(summary["byStatus"][status], 1)
            self.assertEqual(summary["returnCount"], returns)
            self.assertEqual(summary["returnedTaskCount"], int(returns > 0))
            self.assertEqual(summary["executedCount"], 1)
        self.assertEqual(self.request("?status=returned")["items"], [])
        self.assertEqual(self.request("report?month=2026-12")["summary"]["total"], 0)
        item, = self.request("?status=archived")["items"]
        self.assertNotIn("history", item)
        self.assertEqual((item["submitCount"], item["returnCount"], item["version"]), (3, 2, 7))
        self.assertEqual((item["assignedAt"], item["updatedAt"]),
                         ("2026-11-30T23:59:59+08:00", "2026-12-01T00:01:00+08:00"))
        detail = self.request(task["id"] + "/history", role="reviewer")
        self.assertEqual(detail, dict(item, history=task["history"]))
        self.assertEqual(detail["result"], "虚构记录 5")
        self.assertEqual([e["note"] for e in detail["history"] if e["action"] == "return"],
                         ["虚构记录 2", "虚构记录 4"])

    def test_status_and_execution_report(self):
        self.assign()
        self.act(self.assign(), "submit")
        midnight = "2026-12-01T00:00:00+08:00"
        self.act(self.act(self.assign("S1-P1", midnight), "submit"), "return")
        self.act(self.act(self.assign("S1-P2", midnight), "submit"), "archive")
        report = self.request("report?year=2026", role="manager")
        self.assertEqual(report["summary"], self.request()["summary"])
        self.assertEqual(report["summary"], dict(
            total=4, byStatus=dict(assigned=1, submitted=1, returned=1, archived=1),
            executedCount=3, returnedTaskCount=1, returnCount=1, executionRate=75, archiveRate=25))
        first, second = report["byPlan"]
        self.assertEqual((first["planId"], first["total"], first["executionRate"]),
                         ("S1-P1", 3, 66.67))
        self.assertEqual((second["planName"], second["total"], second["archiveRate"]),
                         (domain.plans("S1")[1]["name"], 1, 100))
        self.assertEqual([(m["month"], m["total"], m["returnCount"]) for m in report["byMonth"]],
                         [("2026-11", 2, 0), ("2026-12", 2, 1)])
        query = "?planId=S1-P1&status=returned&month=2026-12"
        selected = self.request("report" + query)
        self.assertEqual(selected["summary"], self.request(query)["summary"])
        self.assertEqual(selected["summary"]["total"], 1)
        self.assertEqual([p["planId"] for p in selected["byPlan"]], ["S1-P1"])

    def test_inclusive_assignment_days_and_order(self):
        a = self.assign(at="2024-02-29T00:00:00+08:00")
        b = self.assign()
        c = self.assign("S1-P2", "2026-12-01T00:00:00+08:00")
        for query, expected in (
                ("year=2024", [a]), ("month=2026-11", [b]),
                ("startDate=2026-11-30&endDate=2026-11-30", [b]),
                ("startDate=2026-11-30", [c, b]), ("endDate=2026-11-30", [b, a]),
                ("planId=S1-P2&startDate=2026-11-30&endDate=2026-12-01", [c])):
            with self.subTest(query=query):
                actual = self.request("?" + query)["items"]
                self.assertEqual([t["id"] for t in actual], [t["id"] for t in expected])

    def test_no_data_and_idle_plans(self):
        self.assertEqual(self.request()["items"], [])
        report = self.request("report")
        self.assertEqual(report["byMonth"], [])
        self.assertEqual([p["planId"] for p in report["byPlan"]], ["S1-P1", "S1-P2"])
        for stats in [report["summary"], *report["byPlan"]]:
            self.assertEqual((stats["total"], sum(stats["byStatus"].values())), (0, 0))
            self.assertIsNone(stats["executionRate"])
            self.assertIsNone(stats["archiveRate"])

    def test_roles_stations_and_read_only_routes(self):
        first = self.assign()
        # 独立库直接构造另一站的虚构历史，用于验证同一查看角色的站内边界。
        second = self.act(self.assign("S2-P2"), "submit")
        history = second["id"] + "/history"
        for role in ("operator", "reviewer", "manager"):
            self.assertEqual([t["id"] for t in self.request(role=role)["items"]], [first["id"]])
            self.rejected(404, history, role=role)
            for method in ("POST", "PUT"):
                self.rejected(403, method=method, role=role)
        self.rejected(403, role="unknown")
        for path in ("", "report", history):
            for role in ("operator", "reviewer"):
                self.rejected(403, path, sid="S2", role=role)
        self.assertEqual(self.request(history, "S2", "manager")["history"], second["history"])
        report = self.request("report", "S2", "manager")
        self.assertEqual(report["stationId"], "S2")
        self.assertEqual(report["summary"]["total"], 1)
        self.assertEqual(report["summary"]["byStatus"]["submitted"], 1)
        self.assertEqual([p["planId"] for p in report["byPlan"]], ["S2-P1", "S2-P2"])

    def test_invalid_query_and_unknown_resource(self):
        for query in ("planId=S2-P1", "status=submit", "status=", "year=26", "month=2026-13",
                      "month=2026-1", "startDate=2026-02-29", "endDate=20261201",
                      "startDate=2026-12-01&endDate=2026-11-30", "year=2026&month=2026-11",
                      "month=2026-11&startDate=2026-11-01", "year=2026&year=2026", "other=1"):
            with self.subTest(query=query):
                for path in ("", "report"):
                    self.rejected(400, path + "?" + query)
        self.rejected(400, self.assign()["id"] + "/history?status=assigned")
        for path in ("missing/history", "report/detail", "unknown"):
            self.rejected(404, path)
