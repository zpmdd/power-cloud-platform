"""通过独立临时 HTTP 服务联验虚构巡检方案、跨期派单及统计。"""
import csv
import io
import sys
import unittest
from collections import Counter
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import test_accounts_http
from identity import test_business

if __package__:
    from .test_batch_inspection_link import HEADER, review
else:
    from test_batch_inspection_link import HEADER, review


BASE = "/stations/S1/"
PLANS = BASE + "standards/plans"
TASKS = BASE + "tasks"
IMPORT = TASKS + "/import"
REVIEW = TASKS + "/review"
INSPECTIONS = BASE + "inspections"
DIRECT = ("2027-12-30", "2028-01-02")
IMPORTED = ("2027-12-31", "2028-01-03")


def sheet(plan, periods):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(HEADER)
    for start, end in periods:
        writer.writerow([plan["stationId"], plan["id"], plan["version"], start, end])
    return output.getvalue()


def assignment(plan, period):
    return dict(planId=plan["id"], planVersion=plan["version"],
                plannedDate=period[0], plannedEndDate=period[1])


class InspectionPeriodTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def read(self, path):
        return self.request("reviewer", path)

    def create(self):
        source = self.read(PLANS + "/S1-P1")
        body = dict(name="虚构跨期巡检", cycle="每周", workPlan="虚构年末资料核对",
                    bindings=source["bindings"], enabled=True, reason="虚构新建")
        self.request("reviewer", PLANS, body, 403)
        self.request("operator", "/stations/S2/standards/plans", body, 403)
        plan = self.request("operator", PLANS, body)
        self.assertEqual((plan["stationId"], plan["name"], plan["version"]), ("S1", body["name"], 1))
        self.assertIn(dict(id=plan["id"], name=plan["name"]), self.read(BASE + "plans"))
        self.assertEqual(self.read(TASKS), [])
        self.selection(plan, [])
        return plan

    def selection(self, plan, expected, **filters):
        query = "?" + urlencode(dict(planId=plan["id"], **filters))
        listing = self.request("operator", INSPECTIONS + query)
        report = self.read(INSPECTIONS + "/report" + query)
        self.assertCountEqual([t["id"] for t in listing["items"]], [t["id"] for t in expected])
        fields = ("status", "version", "plannedDate", "plannedEndDate", "planVersion", "workPlan", "cycle")
        for task in expected:
            row = next(t for t in listing["items"] if t["id"] == task["id"])
            for key in fields:
                self.assertEqual(key in row, key in task)
                self.assertEqual(row.get(key), task.get(key))
        summary = report["summary"]
        self.assertEqual(summary, listing["summary"])
        self.assertEqual(summary["total"], len(expected))
        self.assertEqual(sum(summary["byStatus"].values()), len(expected))
        self.assertEqual(report["byPlan"], [dict(summary, planId=plan["id"], planName=plan["name"])])
        # 派单月由首个历史事件确定，跨月或跨年的计划也只计入一次。
        months = Counter(t["history"][0]["at"][:7] for t in expected)
        self.assertCountEqual([(row["month"], row["total"]) for row in report["byMonth"]], months.items())
        return summary

    def preview(self, plan, periods, request_id):
        body = dict(preview=True, csv=sheet(plan, periods))
        before = self.read(TASKS)
        self.request("reviewer", IMPORT, body, 403)
        self.request("operator", "/stations/S2/tasks/import", body, 403)
        result = self.request("operator", IMPORT, body)
        self.assertTrue(result["previewId"])
        self.assertEqual((result["valid"], result["invalid"], result["duplicates"]), (len(periods), 0, 0))
        self.assertEqual([(r["startDate"], r["endDate"]) for r in result["rows"]], periods)
        self.assertNotIn("tasks", result)
        self.assertEqual(self.read(TASKS), before)
        return dict(body, preview=False, previewId=result["previewId"], requestId=request_id)

    def check_rejections(self, plan):
        body = assignment(plan, DIRECT)
        for missing in ("plannedDate", "planVersion"):
            self.request("operator", TASKS, {k: v for k, v in body.items() if k != missing}, 400)
        for end in (None, "", "2027-12-29", "2028-02-30", "2028-1-2", "2028-01-02T00:00"):
            self.request("operator", TASKS, dict(body, plannedEndDate=end), 400)
        self.request("reviewer", TASKS, body, 403)
        self.request("operator", "/stations/S2/tasks", body, 403)
        invalid = [("2028-01-02", "2028-01-01"), ("2027-02-29", "2027-03-01"), ("2028-02-29", "")]
        for periods, duplicates in ((invalid, 0), ([IMPORTED, IMPORTED], 2)):
            result = self.request("operator", IMPORT, dict(preview=True, csv=sheet(plan, periods)))
            self.assertIsNone(result["previewId"])
            self.assertEqual((result["invalid"], result["duplicates"]), (len(periods), duplicates))
            self.assertTrue(all(row["errors"] for row in result["rows"]))
        for path in (INSPECTIONS, INSPECTIONS + "/report"):
            self.request("reviewer", path + "?plannedYear=2028-01", status=400)
            self.request("reviewer", path + "?plannedStartDate=2028-01-02&plannedEndDate=2028-01-01",
                         status=400)
        self.assertEqual(self.read(TASKS), [])

    def dispatch(self, first):
        direct = self.request("operator", TASKS, assignment(first, DIRECT))
        confirm = self.preview(first, [IMPORTED], "demo-before-revision")
        body = dict(version=first["version"], bindings=first["bindings"], enabled=True,
                    workPlan="虚构跨年复核", cycle="每月", reason="虚构调整")
        second = test_accounts_http.AccountServerTest.request(
            self, (PLANS + "/" + first["id"]).lstrip("/"), headers=self.headers["operator"],
            method="PUT", body=body)
        self.assertEqual(second["version"], 2)
        self.request("operator", IMPORT, confirm, 409)
        self.request("operator", TASKS, assignment(first, IMPORTED), 409)
        self.assertEqual(self.read(TASKS), [direct])
        confirm = self.preview(second, [IMPORTED], "demo-cross-year")
        self.request("reviewer", IMPORT, confirm, 403)
        # 预检后仅更改结束日也必须重新确认，不能误用原预检号。
        altered = sheet(second, [(IMPORTED[0], "2028-01-04")])
        self.request("operator", IMPORT, dict(confirm, csv=altered), 409)
        self.assertEqual(self.read(TASKS), [direct])
        imported, = self.request("operator", IMPORT, confirm)["tasks"]
        for item, plan, period in ((direct, first, DIRECT), (imported, second, IMPORTED)):
            for key, value in assignment(plan, period).items():
                self.assertEqual(item[key], value)
            self.assertEqual((item["title"], item["workPlan"], item["cycle"]),
                             (plan["name"], plan["workPlan"], plan["cycle"]))
        self.assertNotEqual(direct["id"], imported["id"])
        self.assertEqual(direct["inspectionItems"], imported["inspectionItems"])
        self.assertCountEqual(self.read(TASKS), [direct, imported])
        return [direct, imported], confirm

    def check_overlap(self, plan, tasks):
        direct, imported = tasks
        for day, matches in (("2027-12-29", []), (DIRECT[0], [direct]), (IMPORTED[0], tasks),
                             ("2028-01-01", tasks), (DIRECT[1], tasks), (IMPORTED[1], [imported]),
                             ("2028-01-04", [])):
            self.selection(plan, matches, plannedStartDate=day, plannedEndDate=day)
        self.selection(plan, [direct], plannedEndDate=DIRECT[0])
        self.selection(plan, [imported], plannedStartDate=IMPORTED[1])
        self.selection(plan, tasks, plannedStartDate=DIRECT[0], plannedEndDate=IMPORTED[1])
        self.selection(plan, [direct], workPlan=direct["workPlan"], plannedStartDate="2028-01-01")
        self.selection(plan, tasks, plannedYear="2027", plannedStartDate="2028-01-01")
        self.selection(plan, [], plannedYear="2028")
        # year 按派单年度，和计划区间独立取交集，不把跨年工单分摊到两个派单年。
        assigned_years = {t["history"][0]["at"][:4] for t in tasks}
        for year in assigned_years | {"2027", "2028"}:
            expected = [t for t in tasks if t["history"][0]["at"].startswith(year)]
            self.selection(plan, expected, year=year, plannedStartDate="2028-01-01")
            group, = self.read(INSPECTIONS + "/execution?taskType=inspection&year=" + year)["groups"]
            self.assertEqual(group["dateField"], "assignedAt")
            self.assertEqual(group["summary"]["total"], len(expected))
            self.assertEqual(sum(r["total"] for r in group["byMonth"]), len(expected))

    def submit(self, task):
        revised = task["status"] == "returned"
        answers = test_business.answers(task["inspectionItems"], revised)
        body = dict(action="submit", version=task["version"], answers=answers,
                    note="虚构资料重报" if revised else "虚构资料初报")
        saved = self.request("operator", TASKS + "/" + task["id"] + "/actions", body)
        self.assertEqual(saved["history"][:-1], task["history"])
        self.assertEqual(saved["answers"], answers)
        return saved

    def exercise(self, demo):
        with self.service(demo=demo):
            plan = self.create()
            self.check_rejections(plan)
            assigned, confirm = self.dispatch(plan)
            if demo:
                self.assertCountEqual(self.request("manager", TASKS), assigned)
                self.request("manager", TASKS, assignment(plan, DIRECT), 403)
            else:
                self.request(None, TASKS, status=401)
                for path in (TASKS, INSPECTIONS + "/report", PLANS + "/" + plan["id"]):
                    self.request("manager", path, status=403)
            self.request("manager", "/stations/S2/inspections/" + assigned[0]["id"] + "/history", status=404)
            self.request("reviewer", "/stations/S2/inspections?plannedEndDate=" + DIRECT[1], status=403)
            self.check_overlap(plan, assigned)
            first = [self.submit(t) for t in assigned]
            body = review("return", first)
            self.request("operator", REVIEW, body, 403)
            self.request("reviewer", "/stations/S2/tasks/review", body, 403)
            returned = self.request("reviewer", REVIEW, body)["tasks"]
            self.selection(plan, returned, status="returned", plannedStartDate="2028-01-01")
            second = [self.submit(t) for t in returned]
            self.request("reviewer", REVIEW, review("archive", [second[0], first[1]]), 409)
            self.assertCountEqual(self.read(TASKS), second)
            done = self.request("reviewer", REVIEW, review("archive", second))["tasks"]
            for index, task in enumerate(done):
                self.assertEqual((task["status"], task["version"]), ("archived", 5))
                for key in ("id", "plannedDate", "plannedEndDate", "planVersion", "workPlan", "cycle"):
                    self.assertEqual(task[key], assigned[index][key])
                self.assertEqual([e["action"] for e in task["history"]],
                                 ["assign", "submit", "return", "submit", "archive"])
                self.assertEqual(task["history"][1]["answers"], first[index]["answers"])
                self.assertEqual(task["history"][3]["answers"], second[index]["answers"])
                self.assertNotEqual(first[index]["answers"], second[index]["answers"])

        with self.service(demo=demo):
            self.assertEqual(self.request("operator", IMPORT, confirm), dict(tasks=[assigned[1]]))
            self.assertCountEqual(self.read(TASKS), done)
            self.check_overlap(plan, done)
            summary = self.selection(plan, done, status="archived", plannedStartDate="2028-01-01")
            self.assertEqual((summary["total"], summary["executedCount"], summary["byStatus"]["archived"],
                              summary["returnCount"], summary["returnedTaskCount"]), (2, 2, 2, 2, 2))
            for task in done:
                history = self.read(INSPECTIONS + "/" + task["id"] + "/history")
                self.assertEqual({k: history[k] for k in task}, task)
                self.assertEqual((history["submitCount"], history["returnCount"]), (2, 1))
                path = PLANS + "/" + plan["id"] + "/impact?version=" + str(task["planVersion"])
                impact = self.read(path)
                self.assertEqual((impact["taskCount"], impact["versionTaskCount"]), (2, 1))
            for month, count in Counter(t["history"][0]["at"][:7] for t in done).items():
                plans = self.read(PLANS + "?month=" + month)["items"]
                saved = next(p for p in plans if p["id"] == plan["id"])
                self.assertEqual((saved["taskCount"], saved["executedCount"]), (count, count))
            self.assertEqual(self.request("manager", "/stations/S2/tasks"), [])
            self.assertNotIn(plan["id"], [p["id"] for p in self.request("manager", "/stations/S2/plans")])

    def test_demo_roles(self):
        self.exercise(demo=True)

    def test_local_accounts(self):
        self.exercise(demo=False)

    def test_same_start_distinct_end_and_exact_duplicates(self):
        short = ("2028-02-28", "2028-02-29")
        long = ("2028-02-28", "2028-03-01")
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                plan = self.create()
                mixed = dict(preview=True, csv=sheet(plan, [short, long, short]))
                invalid = self.request("operator", IMPORT, mixed)
                self.assertEqual((invalid["valid"], invalid["invalid"], invalid["duplicates"]), (1, 2, 2))
                self.assertEqual([r["line"] for r in invalid["rows"] if r["errors"]], [2, 4])
                self.assertIsNone(invalid["previewId"])
                self.assertEqual(self.read(TASKS), [])
                confirm = self.preview(plan, [short, long], "demo-leap-day")
                tasks = self.request("operator", IMPORT, confirm)["tasks"]
                self.assertEqual(len({t["id"] for t in tasks}), 2)
                self.assertEqual([(t["plannedDate"], t["plannedEndDate"]) for t in tasks], [short, long])
                self.selection(plan, tasks, plannedStartDate="2028-02-29", plannedEndDate="2028-02-29")
                self.selection(plan, [tasks[1]], plannedStartDate="2028-03-01")
                self.selection(plan, [], plannedStartDate="2028-03-02")
                same = self.request("operator", TASKS, assignment(plan, ("2028-03-02", "2028-03-02")))
                self.assertNotIn("plannedEndDate", same)
                self.selection(plan, [same], plannedStartDate="2028-03-02")
                self.selection(plan, tasks + [same], plannedYear="2028")

    def test_existing_single_day_and_text_orders(self):
        for demo in (True, False):
            with self.service(demo=demo):
                plan = self.create()
                text = self.request("operator", TASKS, dict(planId=plan["id"]))
                old = self.request("operator", TASKS, dict(planId=plan["id"], planVersion=1,
                                                          plannedDate="2028-02-27"))
                confirm = self.preview(plan, [("2028-02-29", "2028-02-29")], "demo-single-day")
                imported, = self.request("operator", IMPORT, confirm)["tasks"]
                self.assertNotIn("plannedDate", text)
                for item in (old, imported, text):
                    self.assertNotIn("plannedEndDate", item)
            with self.subTest(demo=demo), self.service(demo=demo):
                self.assertEqual(self.request("operator", IMPORT, confirm), dict(tasks=[imported]))
                self.selection(plan, [old, imported, text])
                self.selection(plan, [old, imported], plannedYear="2028")
                self.selection(plan, [old], plannedStartDate="2028-02-27", plannedEndDate="2028-02-27")
                self.selection(plan, [], plannedStartDate="2028-02-28", plannedEndDate="2028-02-28")
                self.selection(plan, [imported], plannedStartDate="2028-02-29")
                self.selection(plan, [], plannedStartDate="2028-03-01")


if __name__ == "__main__":
    unittest.main()
