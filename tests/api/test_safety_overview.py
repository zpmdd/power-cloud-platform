"""通过独立 HTTP 服务核对两站的虚构安全台账、周月报和导出。"""
import calendar
import csv
import io
import sys
import unittest
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urlencode

if __package__:
    from . import test_http
    from .test_batch_inspection_link import expected_task, task_record
else:
    import test_http
    from test_batch_inspection_link import expected_task, task_record

# 复用独立进程和临时身份库，支持从仓库根目录直接执行。
sys.path.insert(0, str(test_http.ROOT / "services" / "api"))
import test_accounts_http
from identity import test_business


METRICS = {
    "inspectionCount": "安全生产检查", "hazardCount": "发现隐患", "submissionCount": "提交整改",
    "returnCount": "复查退回", "closedCount": "复查销号", "openAtStart": "期初未销号", "openAtEnd": "期末未销号",
}
STATION = {"events": "不安全事件", "inspections": "巡检派发", "work": "工作票档案", "operation": "操作票档案"}
PROJECT = "虚构甲项目部"


def local_day(stamp):
    instant = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    return instant.astimezone(timezone(timedelta(hours=8))).date().isoformat()


def periods_for(stamps):
    result = set()
    for stamp in stamps:
        day = local_day(stamp)
        year, week, _ = date.fromisoformat(day).isocalendar()
        result.update((day[:7], f"{year}-W{week:02}"))
    return result


def period_bounds(period):
    if "-W" in period:
        year, week = map(int, period.split("-W"))
        start = date.fromisocalendar(year, week, 1)
        return "week", start.isoformat(), (start + timedelta(days=6)).isoformat()
    year, month = map(int, period.split("-"))
    return "month", period + "-01", period + "-" + str(calendar.monthrange(year, month)[1])


class SafetyOverviewTest(unittest.TestCase):
    setUp = test_http.ApiTest.setUp
    start_server = test_http.ApiTest.start_server
    stop_server = staticmethod(test_http.ApiTest.stop_server)
    request = test_http.ApiTest.request
    get = test_http.ApiTest.get
    evidence = test_http.ApiTest.evidence

    def sources(self, site):
        """取未按报表时段筛选的源台账。票档显式给下限，避免套用默认月份。"""
        def read(path):
            return self.get(f"/{site}/{path}", role="manager")

        events = read("equipment/events")["items"]
        tickets = read("tickets?startDate=1900-01-01")
        tasks = read("tasks")
        checks = read("safety/inspections")
        hazards = read("safety/hazards")
        for row in events + tickets + tasks + checks + hazards:
            self.assertEqual(row["stationId"], site)
        for path, rows in (("equipment/events", events), ("tickets", tickets),
                           ("safety/inspections", checks), ("safety/hazards", hazards)):
            for row in rows:
                detail = read(path + "/" + row["id"])
                self.assertEqual({k: detail[k] for k in row}, row)
        for row in tasks:
            history = read("inspections/" + row["id"] + "/history")
            self.assertNotIn("taskRevision", history)
            self.assertEqual(expected_task({k: history[k] for k in task_record(row)}), row)
        return checks, hazards, events, tickets, tasks

    def check_overview(self, site, start, end, events, tickets, tasks):
        expected = {"events": [], "tickets": [], "inspections": []}
        for item in events:
            day = local_day(item["occurredAt"])
            if start <= day <= end:
                expected["events"].append(dict(id=item["id"], date=day, title=item["description"],
                                               status=item["status"]))
        for item in tickets:
            if start <= item["archivedOn"] <= end:
                expected["tickets"].append(dict(id=item["id"], date=item["archivedOn"],
                                                title=item["title"], type=item["type"]))
        for task in tasks:
            assignment, = [action for action in task["history"] if action["action"] == "assign"]
            day = local_day(assignment["at"])
            if start <= day <= end:
                expected["inspections"].append(dict(id=task["id"], date=day, title=task["title"],
                                                    status=task["status"]))
        for rows in expected.values():
            rows.sort(key=lambda r: (-date.fromisoformat(r["date"]).toordinal(), r["id"]))
        overview = self.get(f"/{site}/safety/overview?from={start}&to={end}", role="manager")
        self.assertEqual(overview, {"stationId": site, "from": start, "to": end, **expected})
        return expected

    def check_period(self, site, source, period, project=None):
        kind, start, end = period_bounds(period)
        query = urlencode({kind: period, **({"project": project} if project else {})})
        base = f"/{site}/safety/"
        stats = self.get(base + "stats?" + query, role="manager")
        self.assertEqual((stats["stationId"], stats["periodType"], stats["period"],
                          stats["startDate"], stats["endDate"]), (site, kind, period, start, end))
        checks, hazards, events, tickets, tasks = source
        expected = {key: [] for key in METRICS}

        def add(key, item, day, version=None):
            check = key == "inspectionCount"
            expected[key].append(dict(id=item["id"], date=day, project=item["project"],
                                      kind="inspections" if check else "hazards", status=item["status"],
                                      version=version or item["version"],
                                      title=item["content" if check else "description"]))

        for row in checks:
            if (not project or row["project"] == project) and row["checkedDate"] and start <= row["checkedDate"] <= end:
                add("inspectionCount", row, row["checkedDate"])
        for row in hazards:
            if project and row["project"] != project:
                continue
            found = row["foundDate"]
            closed = local_day(row["archivedAt"]) if row["archivedAt"] else None
            if start <= found <= end:
                add("hazardCount", row, found)
            if found < start and (not closed or closed >= start):
                add("openAtStart", row, found)
            if found <= end and (not closed or closed > end):
                add("openAtEnd", row, found)
            for version, event in enumerate(row["history"], 1):
                key = {"submit": "submissionCount", "return": "returnCount", "archive": "closedCount"}.get(event["action"])
                day = local_day(event["at"])
                if key and start <= day <= end:
                    add(key, row, day, version)

        totals, lines = {}, []
        for key, label in METRICS.items():
            details = self.get(base + "stats/details?" + query + "&metric=" + key, role="manager")
            self.assertCountEqual(details, expected[key], (site, period, project, key))
            totals[label] = len(expected[key])
            self.assertEqual(stats[key], totals[label], (site, period, project, key))
            for item in expected[key]:
                lines.append((label, item["id"], item["date"], item["title"], str(item["version"]),
                              item["project"] or "未填项目部"))
        self.assertEqual(stats["openAtEnd"], stats["openAtStart"] + stats["hazardCount"] - stats["closedCount"])

        if not project:
            overview = self.check_overview(site, start, end, events, tickets, tasks)
            projects = {e["id"]: e["project"] for e in events}
            totals.update(dict.fromkeys(STATION.values(), 0))
            for group, rows in overview.items():
                for item in rows:
                    label = STATION[item.get("type", group)]
                    totals[label] += 1
                    owner = projects[item["id"]] if group == "events" else "来源无项目部字段"
                    lines.append((label, item["id"], item["date"], item["title"], "", owner))

        csv_text = self.get(base + "export?" + query, role="manager", mime="text/csv")
        rows = list(csv.DictReader(io.StringIO(csv_text, newline="")))
        scope = "项目部（不含本站概览）" if project else "本站全部"
        for row in rows:
            self.assertEqual(row["统计范围"], scope)
            self.assertEqual((row["站点（虚构样例）"], row["周期"], row["开始日期"], row["结束日期"],
                              row["筛选项目部"]), (site, period, start, end, project or ""))
        self.assertCountEqual([(r["指标"], int(r["数量"])) for r in rows if r["行类型"] == "汇总"], totals.items())
        fields = ("指标", "编号", "业务日期", "标题", "版本", "记录项目部")
        self.assertCountEqual([tuple(r[k] for k in fields) for r in rows if r["行类型"] == "明细"], lines)
        self.assertEqual(len(rows), len(totals) + len(lines))
        return stats

    def action(self, path, item, action, status=200, **fields):
        role = "reviewer" if action in ("return", "archive") else "operator"
        body = dict(action=action, version=item["version"], note="虚构记录", **fields)
        return self.request("POST", f"/S1/{path}/{item['id']}/actions", body, role=role, status=status)

    def test_cross_month_week_and_project_scope(self):
        # 发生日必须已过去。较早的运行环境用另一个已结束的跨月周。
        week = "2026-W49" if self.get("/S1/equipment/events")["asOf"] >= "2026-12-08" else "2025-W01"
        _, first, last = period_bounds(week)
        before = (date.fromisoformat(first) - timedelta(days=1)).isoformat()
        after = (date.fromisoformat(last) + timedelta(days=1)).isoformat()
        other = self.sources("S2")
        check = dict(project=PROJECT, unit="虚构检查组", content="虚构清单核对", plannedDate=before)
        plan = self.request("POST", "/S1/safety/inspections", check)
        executed = self.action("safety/inspections", plan, "execute", checkedDate=first)
        self.action("safety/inspections", plan, "execute", status=409, checkedDate=last)
        # 同一项目内尚未执行的计划不能增加实际检查次数。
        self.request("POST", "/S1/safety/inspections", dict(check, plannedDate=last))
        hazard = dict(owner="虚构小组", location="虚构区域", description="虚构标识缺项", dueDate=after)
        linked = self.request("POST", "/S1/safety/hazards", dict(hazard, inspectionId=executed["id"]))
        self.assertEqual((linked["project"], linked["foundDate"]), (PROJECT, first))
        self.action("safety/inspections", executed, "archive", status=409)
        submitted = self.action("safety/hazards", linked, "submit")
        self.action("safety/hazards", linked, "submit", status=409)
        self.assertEqual(self.get("/S1/safety/hazards/" + linked["id"]), submitted)
        linked = submitted
        for action in ("return", "submit", "archive"):
            linked = self.action("safety/hazards", linked, action)
        self.action("safety/inspections", executed, "archive")
        for project in ("", PROJECT + "乙组"):
            self.request("POST", "/S1/safety/hazards", dict(hazard, foundDate=last, project=project))

        stamps = (before + "T23:59:59", first + "T00:00:00", first + "T23:59:59",
                  last + "T23:59:59", after + "T00:00:00")
        events = [self.request("POST", "/S1/equipment/events", dict(
            occurredAt=stamp, type="other", project=PROJECT, description=f"虚构事件 {n}"))
            for n, stamp in enumerate(stamps)]
        self.action("equipment/events", events[1], "analyze")
        self.action("equipment/events", events[1], "analyze", status=409)

        # 跨月周两端各安排一单，归属期仍由服务记录的首次派发时间决定。
        template = self.get("/S1/standards/plans/S1-P1")
        for day in (first, last):
            self.request("POST", "/S1/tasks", dict(planId=template["id"],
                         planVersion=template["version"], plannedDate=day))
        source = self.sources("S1")
        self.assertEqual(self.sources("S2"), other)
        stats = self.check_period("S1", source, week)
        self.assertEqual((stats["inspectionCount"], stats["hazardCount"]), (1, 3))
        scoped = self.check_period("S1", source, week, PROJECT)
        self.assertEqual((scoped["inspectionCount"], scoped["hazardCount"]), (1, 1))
        self.check_period("S1", source, week, "虚构甲")
        self.check_period("S1", source, first[:7])
        self.check_period("S1", source, last[:7])
        for period in sorted(periods_for(event["at"] for event in linked["history"][1:])):
            self.check_period("S1", source, period, PROJECT)
        included = self.check_overview("S1", first, last, *source[2:])["events"]
        self.assertCountEqual([item["id"] for item in included], [event["id"] for event in events[1:4]])
        self.assertEqual(len(self.check_overview("S1", first, first, *source[2:])["events"]), 2)
        self.evidence(week=week, eventCount=len(included), checks=stats["inspectionCount"],
                      hazards=stats["hazardCount"], projectHazards=scoped["hazardCount"])

    def test_dispatch_day_and_legacy_tasks(self):
        plan = self.get("/S1/standards/plans/S1-P1")
        body = dict(planId=plan["id"], planVersion=plan["version"], plannedDate="2025-01-01")
        self.request("POST", "/S1/tasks", dict(body, planVersion=plan["version"] + 1), status=409)
        task = self.request("POST", "/S1/tasks", body)
        legacy = self.request("POST", "/S1/tasks", {"planId": plan["id"]})
        answers = [dict(itemId=item["id"], value=item["example"]) for item in task["inspectionItems"]]
        submitted = self.action("tasks", task, "submit", answers=answers)
        self.action("tasks", task, "submit", status=409, answers=answers)
        returned = self.action("tasks", submitted, "return")
        resubmitted = self.action("tasks", returned, "submit", answers=answers)
        archived = self.action("tasks", resubmitted, "archive")
        self.assertEqual(self.get("/S1/tasks"), [legacy, archived])
        self.get(f"/S2/inspections/{archived['id']}/history", role="manager", status=404)
        source = self.sources("S1")
        assignments = [row["history"][0]["at"] for row in (legacy, archived)]
        periods = {"2025-W01", "2025-01"} | periods_for(assignments)
        for period in sorted(periods):
            self.check_period("S1", source, period)
        days = [local_day(stamp) for stamp in assignments]
        other = self.check_overview("S2", min(days), max(days), *self.sources("S2")[2:])
        self.assertEqual(other["inspections"], [])
        self.evidence(periods=sorted(periods), dispatches=len(source[-1]))

    def test_site_reports_voided_archives_and_empty_week(self):
        for site in ("S1", "S2"):
            source = self.sources(site)
            november = self.check_period(site, source, "2026-11")
            self.assertEqual(self.get(f"/{site}/safety", role="manager"), november)
            for period in ("2026-12", "2026-W49"):
                self.check_period(site, source, period)
            month = [r for r in source[3] if r["archivedOn"].startswith("2026-11")]
            self.assertEqual(Counter((r["type"], r["status"]) for r in month),
                             {(kind, status): 1 for kind in ("work", "operation")
                              for status in ("archived", "voided")})
            empty = self.check_period(site, source, "2020-W02")
            self.assertTrue(all(empty[key] == 0 for key in METRICS))
            result = self.check_overview(site, empty["startDate"], empty["endDate"], *source[2:])
            self.assertEqual(result, {"events": [], "tickets": [], "inspections": []})
        self.evidence(sites=2, periods=4)

    def test_bad_ranges_and_station_isolation(self):
        overview = "/safety/overview?from=2026-11-30&to=2026-12-06"
        for query in ("", "from=2026-11-30", "from=&to=2026-12-01", "from=2026-11-31&to=2026-12-01",
                      "from=2026-12-01&to=2026-11-30", "from=2026-11-30&from=2026-11-30&to=2026-12-01"):
            self.get("/S1/safety/overview?" + query, status=400)
        for extra in ("project", "department", "stationId"):
            self.get("/S1" + overview + "&" + extra + "=S2", status=400)
        self.get("/S1/safety/stats?month=2026-11&week=2026-W49", status=400)
        self.get("/S1/safety/stats?week=2026-W54", status=400)
        self.get("/S1/safety/stats/details?metric=events", status=400)
        for path in (overview, "/safety/stats?week=2026-W49", "/safety/export?month=2026-11",
                     "/safety/stats/details?metric=hazardCount", "/equipment/events", "/tickets", "/tasks"):
            for role in ("operator", "reviewer"):
                self.get("/S2" + path, role=role, status=403)
        for path in ("safety/inspections/S2-I1", "safety/hazards/S2-H1",
                     "equipment/events/S2-E1", "tickets/S2-W-20261105"):
            record = self.get("/S2/" + path, role="manager")
            self.assertEqual((record["stationId"], record["id"]), ("S2", path.split("/")[-1]))
            self.get("/S1/" + path, role="manager", status=404)
        for path in ("safety/inspections", "safety/hazards", "equipment/events", "tasks"):
            for role in ("manager", "operator", "reviewer"):
                self.request("POST", "/S2/" + path, {}, role=role, status=403)
        self.request("POST", "/S1" + overview, {}, status=403)
        self.evidence()


class SafetyAccountTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service

    def request(self, role, path, body=None, status=200):
        result = test_accounts_http.AccountServerTest.request(
            self, path.lstrip("/"), headers=self.headers[role] if role else {},
            method="POST" if body is not None else "GET", body=body, status=status)
        if status >= 400:
            self.assertTrue(isinstance(result["error"], str) and result["error"].strip())
        return result

    def test_account_station_and_logout(self):
        with self.service():
            overview = "safety/overview?from=2026-11-01&to=2026-11-30"
            details = "safety/stats/details?month=2026-11&metric=inspectionCount"
            export = "safety/export?month=2026-11"
            first, second = "/stations/S1/", "/stations/S2/"
            self.request(None, first + overview, status=401)
            views = {}
            for role, site, other in (("operator", first, second), ("reviewer", first, second),
                                      ("manager", second, first)):
                for path in (overview, details, export, "safety/stats?month=2026-11",
                             "equipment/events", "tickets", "tasks"):
                    self.request(role, other + path, status=403)
                data = self.request(role, site + overview)
                views[role] = data
                sid = data["stationId"]
                self.assertEqual(site, f"/stations/{sid}/")
                self.assertEqual((len(data["events"]), len(data["tickets"])), (3, 4))
                check, = self.request(role, site + details)
                report = self.request(role, site + export)
                rows = list(csv.DictReader(io.StringIO(report, newline="")))
                self.assertEqual({row["站点（虚构样例）"] for row in rows}, {sid})
                ids = [row["编号"] for row in rows if row["行类型"] == "明细"
                       and row["指标"] in (*STATION.values(), METRICS["inspectionCount"])]
                sources = data["events"] + data["tickets"] + data["inspections"]
                self.assertCountEqual(ids, [check["id"]] + [row["id"] for row in sources])
            self.assertEqual(views["operator"], views["reviewer"])
            self.request("manager", second + "tasks", {"planId": "S2-P1"}, status=403)
            self.assertTrue(self.request("operator", "/logout", {})["ok"])
            for path in (overview, details, export):
                self.request("operator", first + path, status=401)
            self.assertEqual(self.request("manager", second + overview), views["manager"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
