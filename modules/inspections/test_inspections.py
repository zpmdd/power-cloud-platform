"""使用独立隔离库和虚构任务，动作由现有生产与巡检流程产生。"""
import csv
import io
import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

import testkit
import domain
from inspection import assignment
from modules import inspections, production, standards


class InspectionsTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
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
        self.db.commit()
        self.assign()
        inspections.initialize(self.db)
        self.db.rollback()
        self.assertEqual(self.request()["items"], [])

        task = self.assign()
        before = self.db.total_changes
        testkit.read_only(self.db)
        original = self.request()["items"]
        inspections.initialize(self.db)
        inspections.initialize(self.db)
        for path in ("", "report", task["id"] + "/history"):
            self.request(path)
        self.assertEqual(self.db.total_changes, before)
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(self.request()["items"], original)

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

    def test_planned_dates_intersect_assignment_dates_without_filling_legacy_fields(self):
        standards.initialize(self.db)
        legacy = self.assign()

        def issue(at, day, earlier=False):
            body = dict(planId="S1-P1", planVersion=1, plannedDate=day)
            snapshot = assignment(self.db, "S1", "operator", body)
            if earlier:  # 旧逐项单只保存了计划日期和版本。
                snapshot.pop("workPlan")
                snapshot.pop("cycle")
            with patch("domain.now", return_value=at):
                return domain.change_task(self.db, "S1", None, "operator", body, snapshot=snapshot)

        november = "2026-11-30T23:59:59+08:00"
        december = "2026-12-01T00:00:00+08:00"
        past = issue(november, "2026-12-01", earlier=True)
        a = issue(november, "2026-12-31")
        b = issue(december, "2027-01-01")
        testkit.read_only(self.db)
        for params, expected in (
                ("month=2026-11", [a, past, legacy]),
                ("plannedEndDate=2026-11-30", []),
                ("plannedEndDate=2026-12-01", [past]),
                ("plannedStartDate=2026-12-31", [b, a]),
                ("year=2026&plannedStartDate=2027-01-01", [b]),
                ("month=2026-11&plannedStartDate=2026-12-31&plannedEndDate=2027-01-01", [a]),
                ("month=2026-12&plannedStartDate=2027-01-01&plannedEndDate=2027-01-01", [b]),
                ("startDate=2026-11-30&endDate=2026-12-01&plannedEndDate=2026-12-31", [a, past]),
                ("endDate=2026-11-30&plannedStartDate=2027-01-01", []),
                (urlencode(dict(workPlan=a["workPlan"])), [b, a])):
            with self.subTest(params=params):
                listing = self.request("?" + params)
                report = self.request("report?" + params)
                self.assertEqual([row["id"] for row in listing["items"]], [row["id"] for row in expected])
                self.assertEqual(listing["summary"], report["summary"])
                self.assertEqual(report["summary"]["total"], len(expected))
                self.assertEqual(sum(row["total"] for row in report["byPlan"]), len(expected))
                self.assertEqual(sum(row["total"] for row in report["byMonth"]), len(expected))
                self.assertEqual(listing["workPlans"], [a["workPlan"]])
                self.assertEqual(report["workPlans"], listing["workPlans"])
        for task in (past, legacy):
            detail = self.request(task["id"] + "/history")
            self.assertNotIn("workPlan", detail)
            self.assertNotIn("cycle", detail)
            self.assertEqual(detail.get("plannedDate"), task.get("plannedDate"))
        self.assertNotIn("plannedDate", self.request(legacy["id"] + "/history"))

    def test_overlapping_periods_use_start_year_and_count_each_task_once(self):
        standards.initialize(self.db)

        def issue(start, end=None):
            body = dict(planId="S1-P1", planVersion=1, plannedDate=start)
            if end:
                body["plannedEndDate"] = end
            snapshot = assignment(self.db, "S1", "operator", body)
            with patch("domain.now", return_value="2026-11-30T23:59:59+08:00"):
                return domain.change_task(self.db, "S1", None, "operator", body, snapshot=snapshot)

        legacy = self.assign()
        span = issue("2026-12-30", "2027-01-03")
        single = issue("2027-01-03")
        nested = issue("2027-01-01", "2027-01-02")
        testkit.read_only(self.db)
        for params, expected in (
                ("plannedEndDate=2026-12-29", []),
                ("plannedEndDate=2026-12-30", [span]),
                ("plannedStartDate=2027-01-01&plannedEndDate=2027-01-01", [nested, span]),
                ("plannedStartDate=2027-01-03", [single, span]),
                ("plannedStartDate=2027-01-04", []),
                ("plannedStartDate=2026-12-01&plannedEndDate=2027-02-01", [nested, single, span]),
                ("plannedYear=2026&plannedStartDate=2027-01-01", [span]),
                ("plannedYear=2027&plannedEndDate=2027-01-02", [nested]),
                ("plannedYear=2027&month=2026-11", [nested, single]),
                ("plannedYear=2027&year=2027", []),
                ("year=2026", [nested, single, span, legacy])):
            with self.subTest(params=params):
                listing = self.request("?" + params)
                report = self.request("report?" + params)
                self.assertEqual([row["id"] for row in listing["items"]], [row["id"] for row in expected])
                self.assertEqual(listing["summary"], report["summary"])
                self.assertEqual(report["summary"]["total"], len(expected))
                self.assertEqual(report["byPlan"][0]["total"], len(expected))
                self.assertEqual(report["byMonth"], [dict(month="2026-11", **report["summary"])] if expected else [])
        self.assertEqual(self.request(span["id"] + "/history")["plannedEndDate"], "2027-01-03")
        for task in (legacy, single):
            self.assertNotIn("plannedEndDate", self.request(task["id"] + "/history"))
        group, = self.request("execution?taskType=inspection&year=2026")["groups"]
        self.assertEqual(group["byMonth"][10]["total"], 4)
        self.assertEqual(group["byMonth"][11]["total"], 0)
        self.assertEqual(self.request("execution?taskType=inspection&year=2027")["groups"][0]["summary"]["total"], 0)

    def test_exact_historical_work_plan_and_station_options(self):
        standards.initialize(self.db)
        path = ["plans", "S1-P1"]
        original = standards.handle(self.db, "GET", "S1", path, {}, "operator", {})
        name = original["workPlan"]
        changed = name + " A+B & 新版"

        def issue(version):
            body = dict(planId="S1-P1", planVersion=version, plannedDate="2026-11-01")
            snapshot = assignment(self.db, "S1", "operator", body)
            return domain.change_task(self.db, "S1", None, "operator", body, snapshot=snapshot)

        old = issue(1)
        edit = dict(version=1, enabled=True, bindings=original["bindings"], cycle="每季",
                    workPlan=changed, reason="虚构方案改版")
        standards.handle(self.db, "PUT", "S1", path, {}, "operator", edit)
        with self.assertRaises(domain.Problem) as stale:
            issue(1)
        self.assertEqual(stale.exception.status, 409)
        new = issue(2)
        elsewhere = "另一站的虚构工作计划"
        domain.change_task(self.db, "S2", None, "operator", dict(planId="S2-P1"),
                           snapshot=dict(workPlan=elsewhere, cycle="每年", plannedDate="2026-11-01"))
        self.assertEqual(self.request("", "S2", "manager")["workPlans"], [elsewhere])
        self.rejected(403, "report?" + urlencode(dict(workPlan=elsewhere)), sid="S2", role="reviewer")
        for role in ("operator", "reviewer", "manager"):
            for value, tasks in ((name, [old]), (changed, [new]), (changed.lower(), []),
                                 (name[:-1], []), (elsewhere, [])):
                params = "?" + urlencode(dict(workPlan=value, planId="S1-P1", plannedEndDate="2026-11-01"))
                listing = self.request(params, role=role)
                report = self.request("report" + params, role=role)
                self.assertEqual(listing["workPlans"], sorted([name, changed]))
                self.assertEqual([item["id"] for item in listing["items"]], [item["id"] for item in tasks])
                self.assertEqual(listing["summary"], report["summary"])
                self.assertEqual(report["byPlan"][0]["total"], len(tasks))
        for task, version, plan, cycle in ((old, 1, name, original["cycle"]), (new, 2, changed, "每季")):
            detail = self.request(task["id"] + "/history")
            self.assertEqual((detail["planVersion"], detail["workPlan"], detail["cycle"]), (version, plan, cycle))

    def test_no_data_and_idle_plans(self):
        self.assertEqual(self.request()["items"], [])
        report = self.request("report")
        self.assertEqual(report["byMonth"], [])
        self.assertEqual([p["planId"] for p in report["byPlan"]], ["S1-P1", "S1-P2"])
        for stats in [report["summary"], *report["byPlan"]]:
            self.assertEqual((stats["total"], sum(stats["byStatus"].values())), (0, 0))
            self.assertIsNone(stats["executionRate"])
            self.assertIsNone(stats["archiveRate"])

    def test_registered_plan_in_station_directory(self):
        name = "虚构巡检资料核对方案"
        plan = domain.register_plan(self.db, "S1", name)
        other = domain.register_plan(self.db, "S2", name)
        query = "?planId=" + plan["id"]
        idle, = self.request("report" + query)["byPlan"]
        self.assertEqual((idle["planId"], idle["planName"], idle["total"]), (plan["id"], name, 0))
        self.assertEqual(self.request(query)["items"], [])
        self.rejected(400, "report" + query, sid="S2", role="manager")
        self.rejected(400, "?planId=" + other["id"], role="manager")

        self.assign()
        task = self.act(self.assign(plan["id"]), "submit")
        row, = self.request(query, role="reviewer")["items"]
        self.assertEqual((row["id"], row["title"]), (task["id"], name))
        report = self.request("report", role="manager")
        self.assertEqual([item["planId"] for item in report["byPlan"]], ["S1-P1", "S1-P2", plan["id"]])
        self.assertEqual([item["total"] for item in report["byPlan"]], [1, 0, 1])
        self.assertEqual(report["byPlan"][-1]["executedCount"], 1)
        self.assertEqual(self.request("report" + query)["summary"], self.request(query)["summary"])

    def test_missing_catalog_groups_by_saved_id_without_registering_plans(self):
        first = domain.register_plan(self.db, "S1", "虚构档案甲")["id"]
        second = domain.register_plan(self.db, "S1", "虚构档案乙")["id"]
        other = domain.register_plan(self.db, "S2", "虚构档案甲")["id"]
        self.assign()
        self.assign(first)
        submitted = self.act(self.assign(first), "submit")
        self.assign(second)
        self.assign(other)
        # 只在本用例的隔离库中模拟历史任务完整、目录记录缺失的状态。
        self.db.execute("DELETE FROM inspection_plan_names")
        changes = self.db.total_changes
        testkit.read_only(self.db)
        for role in ("operator", "reviewer", "manager"):
            listing = self.request(role=role)
            report = self.request("report", role=role)
            self.assertEqual(listing["historicalPlanIds"], sorted([first, second]))
            self.assertEqual(report["historicalPlanIds"], listing["historicalPlanIds"])
            self.assertEqual(listing["summary"], report["summary"])
            self.assertEqual(sum(row["total"] for row in report["byPlan"]), 4)
            groups = {row["planId"]: row for row in report["byPlan"]}
            self.assertEqual(set(groups), {"S1-P1", "S1-P2", first, second})
            self.assertEqual((groups[first]["total"], groups[second]["total"]), (2, 1))
            for pid in (first, second):
                self.assertIn(pid, groups[pid]["planName"])
                self.assertIn("目录缺失", groups[pid]["planName"])
            params = "?planId=" + first + "&status=submitted"
            item, = self.request(params, role=role)["items"]
            self.assertEqual(item["id"], submitted["id"])
            selected, = self.request("report" + params, role=role)["byPlan"]
            self.assertEqual((selected["planId"], selected["total"]), (first, 1))
            self.rejected(400, "report?planId=" + other, role=role)
        self.assertEqual(self.request("report", "S2", "manager")["historicalPlanIds"], [other])
        self.assertEqual(domain.plans("S1", self.db), domain.plans("S1"))
        with self.assertRaises(domain.Problem) as unavailable:
            assignment(self.db, "S1", "operator", dict(planId=first))
        self.assertEqual(unavailable.exception.status, 400)
        self.assertEqual(self.db.total_changes, changes)

    def test_read_only_legacy_database_without_directory_table(self):
        pid = domain.register_plan(self.db, "S1", "虚构历史巡检")["id"]
        self.assign(pid)
        old = testkit.module_db(self)
        old.execute("CREATE TABLE tasks(station TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(station,id))")
        old.executemany("INSERT INTO tasks VALUES(?,?,?)", self.db.execute("SELECT * FROM tasks"))
        testkit.read_only(old)
        report = inspections.handle(old, "GET", "S1", ["report"], {"planId": [pid]}, "manager", {})
        self.assertEqual(report["historicalPlanIds"], [pid])
        self.assertEqual(report["byPlan"][0]["total"], 1)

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
                      "month=2026-11&startDate=2026-11-01", "year=2026&year=2026", "other=1",
                      "plannedYear=26", "plannedYear=", "plannedYear=2026&plannedYear=2027",
                      "plannedStartDate=2026-02-29", "plannedEndDate=20261201",
                      "plannedStartDate=2027-01-01&plannedEndDate=2026-12-31",
                      "plannedStartDate=", "plannedEndDate=2026-01-01&plannedEndDate=2026-01-01",
                      "workPlan=%20", "workPlan=A&workPlan=B", "workPlan=ABC%0A", "workPlan=" + "X" * 81):
            with self.subTest(query=query):
                for path in ("", "report"):
                    self.rejected(400, path + "?" + query)
        self.rejected(400, self.assign()["id"] + "/history?status=assigned")
        for path in ("missing/history", "report/detail", "unknown"):
            self.rejected(404, path)

    def test_half_up_rates_and_export(self):
        task = self.assign()
        for _ in range(31):
            self.assign()
        task = self.act(self.act(task, "submit"), "return")
        self.assertEqual(self.request()["summary"]["executionRate"], 3.13)
        self.assertEqual(self.request()["summary"]["archiveRate"], 0)
        self.act(self.act(task, "submit"), "archive")
        report = self.request("report?year=2026")
        query = "?year=2026&startMonth=11&endMonth=11&taskType=inspection"
        group, = self.request("execution" + query)["groups"]
        for row in (self.request()["summary"], report["summary"], report["byPlan"][0],
                    report["byMonth"][0], group["summary"], group["byMonth"][0]):
            self.assertEqual((row["total"], row["executedCount"], row["byStatus"]["archived"]),
                             (32, 1, 1))
            self.assertEqual((row["executionRate"], row["archiveRate"]), (3.13, 3.13))
        for row in self.export(query):
            self.assertEqual((row["执行率"], row["归档率"]), ("3.13%", "3.13%"))
        self.assign()
        self.assertEqual(self.request()["summary"]["archiveRate"], 3.03)

    def test_history_includes_assigned_standard_types(self):
        standards.initialize(self.db)
        body = dict(planId="S1-P1", planVersion=1, plannedDate="2027-01-02")
        frozen = assignment(self.db, "S1", "operator", body)
        task = domain.change_task(self.db, "S1", None, "operator", body, snapshot=frozen)
        items = self.request(task["id"] + "/history")["inspectionItems"]
        self.assertEqual(items, frozen["inspectionItems"])
        self.assertEqual({(i["inspectionType"], i["deviceType"]) for i in items}, {("日常巡检", "逆变器")})

    def test_each_submission_keeps_its_own_snapshot(self):
        standards.initialize(self.db)
        body = dict(planId="S1-P2", planVersion=1, plannedDate="2027-01-02")
        frozen = assignment(self.db, "S1", "operator", body)
        with patch("domain.now", return_value="2026-11-30T23:59:59+08:00"):
            task = domain.change_task(self.db, "S1", None, "operator", body, snapshot=frozen)
        choices, note = task["inspectionItems"]
        versions = []
        for attempt in (1, 2):
            answers = [dict(itemId=choices["id"], value=choices["options"][:attempt]),
                       dict(itemId=note["id"], value=f"虚构勾选结果 {attempt}")]
            versions.append(answers)
            task = domain.change_task(self.db, "S1", task["id"], "operator",
                                      dict(action="submit", version=task["version"], note="虚构填报",
                                           answers=answers[::-1]))
            task = self.act(task, "return" if attempt == 1 else "archive")

        history = self.request(task["id"] + "/history")
        self.assertEqual((history["planVersion"], history["plannedDate"]), (1, "2027-01-02"))
        self.assertEqual(history["inspectionItems"], frozen["inspectionItems"])
        self.assertEqual(history["answers"], versions[-1])
        self.assertEqual([e["action"] for e in history["history"]],
                         ["assign", "submit", "return", "submit", "archive"])
        self.assertEqual([e["answers"] for e in history["history"] if "answers" in e], versions)
        self.assertEqual(self.request("?month=2027-01")["items"], [])
        item, = self.request("?month=2026-11")["items"]
        self.assertEqual(history, dict(item, history=task["history"]))
        params = "?" + urlencode(dict(plannedStartDate="2027-01-02", workPlan=frozen["workPlan"],
                                      month="2026-11", status="archived"))
        result = self.request(params, role="reviewer")
        report = self.request("report" + params, role="manager")
        self.assertEqual(result["items"], [item])
        self.assertEqual(result["summary"], report["summary"])
        self.assertEqual(report["byMonth"], [dict(month="2026-11", **result["summary"])])
        self.assertEqual((item["submitCount"], result["summary"]["executedCount"],
                          result["summary"]["returnCount"]), (2, 1, 1))
        group, = self.request("execution?taskType=inspection&year=2026")["groups"]
        self.assertEqual(group["byMonth"][10]["byStatus"]["archived"], 1)
        self.assertEqual(group["summary"]["executedCount"], 1)

    def export(self, query):
        name, mime, content = self.request("execution/export" + query)
        self.assertTrue(name.endswith(".csv"))
        self.assertEqual(mime, "text/csv")
        self.assertTrue(content.startswith("\ufeff"))
        return list(csv.DictReader(io.StringIO(content[1:])))

    def production_task(self, start, end, *actions):
        body = dict(planId="S1-PP1", startDate=start, endDate=end)
        task = production.handle(self.db, "POST", "S1", ["tasks"], {}, "operator", body)
        for action in actions:
            role = "operator" if action == "submit" else "reviewer"
            body = dict(action=action, version=task["version"], note="虚构生产记录")
            task = production.handle(self.db, "POST", "S1", ["tasks", task["id"], "actions"],
                                     {}, role, body)
        return task

    def assert_incomplete(self, kind, *paths):
        before = self.db.total_changes
        for path in paths:
            with self.subTest(path=path):
                with self.assertRaises(domain.Problem) as caught:
                    self.request(path)
                self.assertEqual(caught.exception.status, 409)
                self.assertIn(kind, str(caught.exception))
                self.assertIn("流转", str(caught.exception))
        self.assertEqual(self.db.total_changes, before)

    def test_missing_assignment_cannot_be_dated_from_submission(self):
        production.initialize(self.db)
        task = self.act(self.assign(), "submit")
        normal = self.assign("S1-P2")
        other = self.assign("S2-P1")
        history = task["id"] + "/history"
        assigned, sent = task.pop("history")
        for patch_data in ({}, {"history": None}, {"history": []}, {"history": {}},
                           {"history": [None]}, {"history": [sent]},
                           {"history": [dict(assigned, at=None), sent]}):
            with self.subTest(patch_data=patch_data):
                self.db.execute("UPDATE tasks SET data=? WHERE id=?", (json.dumps({**task, **patch_data}), task["id"]))
                self.assert_incomplete("巡检", "", "report", history, "?month=2026-11",
                                       "execution?taskType=inspection&year=2026&endMonth=11",
                                       "execution/export?year=2026")
                self.assertEqual(self.request("?planId=S1-P2")["items"][0]["id"], normal["id"])
                self.assertEqual(self.request("report?status=assigned")["summary"]["total"], 1)
                self.assertEqual(self.request("?plannedYear=2026")["items"], [])
                self.assertEqual(self.request(normal["id"] + "/history")["history"], normal["history"])
                self.assertEqual(self.request("execution?taskType=production")["groups"][0]["summary"]["total"], 0)
                self.assertEqual(self.request("", "S2", "manager")["items"][0]["id"], other["id"])
                self.rejected(403, "report", sid="S2")
                self.rejected(404, history, sid="S2", role="manager")

    def test_partial_inspection_history_only_blocks_matching_period(self):
        production.initialize(self.db)
        task = self.act(self.act(self.assign(), "submit"), "archive")
        normal = self.assign(at="2026-12-01T12:00:00+08:00")
        first, sent, archived = task["history"]
        november = "?year=2026&startMonth=11&endMonth=11"
        december = "?year=2026&startMonth=12&endMonth=12"
        snapshot = self.request("execution" + november)["snapshot"]
        for events in ([first, archived], [first, sent, dict(archived, action="return")],
                       [first, sent, dict(archived, role="operator")], [first, sent, None]):
            with self.subTest(events=events):
                self.db.execute("UPDATE tasks SET data=? WHERE id=?",
                                (json.dumps(dict(task, history=events)), task["id"]))
                self.assert_incomplete("巡检", task["id"] + "/history", "?month=2026-11",
                                       "report?year=2026", "execution" + november,
                                       "execution/export" + november + "&snapshot=" + snapshot)
                self.assertEqual(self.request("report?startDate=2026-12-01")["summary"]["total"], 1)
                self.assertEqual(self.request("?month=2026-12")["items"][0]["id"], normal["id"])
                self.assertEqual(self.request("execution" + december)["groups"][1]["summary"]["total"], 1)
                self.assertEqual(self.export(december)[-1]["总任务"], "1")

    def test_production_history_checked_only_in_requested_station_type_and_month(self):
        production.initialize(self.db)
        task = self.production_task("2026-11-30", "2026-12-02", "submit", "archive")
        self.production_task("2026-12-15", "2026-12-16")
        self.assign()
        first, sent, archived = task["history"]
        november = "?year=2026&startMonth=11&endMonth=11"
        snapshot = self.request("execution" + november)["snapshot"]
        for events in (None, [], [None], [first, archived], [first, sent, dict(archived, role="operator")]):
            with self.subTest(events=events):
                self.db.execute("UPDATE production_tasks SET history=? WHERE id=?", (json.dumps(events), task["id"]))
                self.assert_incomplete("生产", "execution" + november, "execution?taskType=production",
                                       "execution/export" + november + "&snapshot=" + snapshot)
                self.assertEqual(self.request("report")["summary"]["total"], 1)
                self.assertEqual(self.export(november + "&taskType=inspection")[-1]["总任务"], "1")
                self.assertEqual(self.export("?taskType=production&startMonth=12")[-1]["总任务"], "1")
                other = self.request("execution" + november, "S2", "manager")
                self.assertEqual([g["summary"]["total"] for g in other["groups"]], [0, 0])
                self.rejected(403, "execution/export", sid="S2")
        self.db.execute("UPDATE production_tasks SET history=? WHERE id=?", ("[", task["id"]))
        self.assert_incomplete("生产", "execution" + november, "execution/export" + november)

    def test_legacy_production_and_rescheduled_tasks_use_production_history_rules(self):
        production.initialize(self.db)
        task = self.production_task("2026-11-01", "2026-11-02")
        old = task["history"][0]
        for key in ("planVersion", "description", "project", "approvalRequestId"):
            old.pop(key, None)
        self.db.execute("UPDATE production_tasks SET history=? WHERE id=?", (json.dumps([old]), task["id"]))
        query = "?taskType=production&startMonth=11&endMonth=12"
        self.assertEqual(self.export(query)[0]["总任务"], "1")
        moved = production.handle(self.db, "PUT", "S1", ["tasks", task["id"]], {}, "operator",
                                  dict(startDate="2026-12-01", endDate="2026-12-02", version=1, reason="虚构调期"))
        self.assertEqual([r["总任务"] for r in self.export(query)], ["0", "1", "1"])
        moved["history"][-1]["after"] = {}
        self.db.execute("UPDATE production_tasks SET history=? WHERE id=?", (json.dumps(moved["history"]), task["id"]))
        self.assert_incomplete("生产", "execution" + query, "execution/export" + query)

    def test_grouped_execution_and_weighted_totals(self):
        production.initialize(self.db)
        self.production_task("2026-11-30", "2026-12-02", "submit", "return", "submit", "archive")
        self.production_task("2026-12-31", "2027-01-02", "submit")
        self.production_task("2026-12-18", "2026-12-20", "submit", "return")
        self.production_task("2027-01-01", "2027-01-02")
        self.production_task("2026-09-01", "2026-09-30")
        self.assign()
        self.act(self.act(self.assign(), "submit"), "return")
        self.act(self.assign("S2-P2"), "submit")
        query = "?year=2026&startMonth=10&endMonth=12"
        testkit.read_only(self.db)
        report = self.request("execution" + query, role="manager")
        prod, patrol = report["groups"]
        self.assertEqual((prod["taskType"], prod["dateField"]), ("production", "startDate"))
        self.assertEqual((patrol["taskType"], patrol["dateField"]), ("inspection", "assignedAt"))
        self.assertEqual(prod["summary"]["byStatus"],
                         dict(assigned=0, submitted=1, returned=1, archived=1))
        self.assertEqual(prod["summary"]["archiveRate"], 33.33)
        self.assertEqual(prod["summary"]["executedCount"], 3)
        self.assertEqual(prod["summary"]["returnCount"], 2)
        self.assertEqual([(r["month"], r["total"], r["archiveRate"]) for r in prod["byMonth"]],
                         [("2026-10", 0, None), ("2026-11", 1, 100), ("2026-12", 2, 0)])
        self.assertEqual(patrol["summary"]["total"], 2)
        self.assertEqual(patrol["summary"]["inProgressCount"], 2)
        self.assertEqual(patrol["summary"]["executionRate"], 50)
        self.assertEqual(patrol["byMonth"][1]["returnCount"], 1)
        for group in report["groups"]:
            for row in [group["summary"], *group["byMonth"]]:
                states = row["byStatus"]
                self.assertEqual(row["total"], row["inProgressCount"] + states["submitted"] + states["archived"])
        self.assertEqual(self.request("execution" + query + "&taskType=production")["groups"], [prod])
        other = self.request("execution" + query, "S2", "manager")["groups"]
        self.assertEqual([g["summary"]["total"] for g in other], [0, 1])
        rows = self.export(query + "&snapshot=" + report["snapshot"])
        self.assertEqual(len(rows), 8)
        self.assertEqual([r["任务类型"] for r in rows], ["生产"] * 4 + ["巡检"] * 4)
        self.assertEqual([r["归档率"] for r in rows],
                         ["", "100.00%", "0.00%", "33.33%", "", "0.00%", "", "0.00%"])
        self.assertEqual((rows[3]["月份"], rows[3]["未审核"], rows[3]["执行中（待填报及退回）"]),
                         ("合计", "1", "1"))

    def test_execution_conflict_and_access(self):
        production.initialize(self.db)
        query = "?year=2026"
        report = self.request("execution" + query, role="reviewer")
        self.assertEqual([len(group["byMonth"]) for group in report["groups"]], [12, 12])
        self.assertTrue(all(g["summary"]["executionRate"] is None for g in report["groups"]))
        snapshot = query + "&snapshot=" + report["snapshot"]
        self.assign("S2-P1")
        self.assertEqual(len(self.export(snapshot)), 26)
        task = self.assign()
        self.rejected(409, "execution/export" + snapshot)
        latest = self.request("execution" + query)
        with self.assertRaises(domain.Problem) as conflict:
            domain.change_task(self.db, "S1", task["id"], "operator",
                               dict(action="submit", version=0, note="虚构过期填报"))
        self.assertEqual(conflict.exception.status, 409)
        self.assertEqual(self.request("execution" + query), latest)
        for path in ("execution", "execution/export"):
            for role in ("operator", "reviewer"):
                self.rejected(403, path, sid="S2", role=role)
            self.rejected(403, path, method="POST", role="manager")
            for params in ("year=20", "year=2026&year=2026", "startMonth=0", "endMonth=13",
                           "startMonth=5&endMonth=04", "taskType=wrong", "snapshot=", "stationId=S2"):
                self.rejected(400, path + "?" + params)
        self.rejected(400, "execution" + snapshot)
