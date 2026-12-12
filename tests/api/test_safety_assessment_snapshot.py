"""从虚构站点的实际 HTTP 读写核对安全周月报、奖惩明细与年度双维下载。"""
import csv
import io
import unittest
from typing import NamedTuple
from urllib.parse import parse_qs, urlencode

if __package__:
    from . import test_activity_imports, test_assessment_link, test_event_import, test_safety_overview
else:
    import test_activity_imports
    import test_assessment_link
    import test_event_import
    import test_safety_overview


class Report(NamedTuple):
    query: str
    export: str


def safety(period, project=None):
    key, _, _ = test_safety_overview.period_bounds(period)
    query = urlencode({key: period, **({"project": project} if project else {})})
    return Report("safety/stats?" + query + "&includeSnapshot=1",
                  "safety/export?" + query + ("" if project else "&includeTicketDetails=1"))


def assessment(annual=False, **filters):
    base = "assessments/annual" if annual else "assessments"
    query = "?" + urlencode(filters)
    return Report(base + query, base + "/export" + query)


WEEK = test_event_import.WEEK
PROJECT = test_event_import.PROJECT + " & 乙"
DECEMBER, JANUARY = "2024-12", "2025-01"
YEAR = assessment(annual=True, year="2024")
RANGE = assessment(annual=True, year="2024", startMonth=11, endMonth=12)
DETAILS = assessment(year="2024")
TICKET_TIME = "票据完成时间（东八区）"


class SafetyAssessmentSnapshotTest(unittest.TestCase):
    # 独立服务和临时身份库。save 同时核各次业务版本、过期重试和站内操作记录。
    setUp = test_activity_imports.ActivityImportsTest.setUp
    save = test_activity_imports.ActivityImportsTest.save
    changes = test_activity_imports.ActivityImportsTest.changes

    def get(self, path, site="S1", status=200):
        role = self.api.reader if site == "S1" else "manager"
        return self.api.request(role, f"/stations/{site}/{path}", status=status)

    def read(self, report, site="S1"):
        result = self.get(report.query, site)
        self.assertEqual(result["stationId"], site)
        self.assertRegex(result.get("snapshot", ""), r"^[0-9a-f]{64}\Z", report.query)
        return result

    def download(self, report, snapshot, *, site="S1", group=None, status=200):
        path = report.export + ("&group=" + group if group else "")
        result = self.get(path + "&snapshot=" + snapshot, site, status)
        if status == 409:
            self.assertIn("刷新", result["error"])
        if status != 200:
            return
        # 同一期间未修订时，旧下载入口与携带本次快照的文件应逐字相同。
        self.assertEqual(result, self.get(path, site))
        reader = csv.DictReader(io.StringIO(result, newline=""), strict=True)
        first = reader.fieldnames[0]
        self.assertIn("虚构", first)
        rows = list(reader)
        self.assertTrue(all(row[first] == site and None not in row for row in rows))
        return rows

    def stale(self, report, previous):
        groups = ("month", "unit") if report.query.startswith("assessments/annual?") else (None,)
        for group in groups:
            self.download(report, previous["snapshot"], group=group, status=409)
        current = self.read(report)
        self.assertNotEqual(current["snapshot"], previous["snapshot"])
        return current

    def test_snapshot_requires_one_valid_digest_and_matching_station_scope_and_source(self):
        # 即使是同一批空明细，也要绑定原条件。授权失败优先于快照校验。
        project = safety(JANUARY, PROJECT)
        month = assessment(month=JANUARY, kind="penalty", status="pending")
        cases = (
            (safety(WEEK), safety(DECEMBER)),
            (safety(JANUARY), project),
            (project, safety(JANUARY, PROJECT + "分部")),
            (month, assessment(month=JANUARY, kind="reward", status="pending")),
            (month, assessment(month=JANUARY, kind="penalty", status="confirmed")),
            (month, assessment(month=JANUARY, kind="penalty", status="pending", unit="次")),
            (DETAILS, YEAR),
            (YEAR, RANGE),
            (RANGE, assessment(annual=True, year="2024", startMonth=10, endMonth=12)),
            (YEAR, assessment(annual=True, year="2025")),
            (safety(WEEK), DETAILS),
        )
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                for report, changed in cases:
                    with self.subTest(query=report.query, changed=changed.export):
                        token = self.read(report)["snapshot"]
                        self.download(changed, token, status=409)
                for report in (safety(WEEK), project, month, YEAR):
                    with self.subTest(query=report.query):
                        token = self.read(report)["snapshot"]
                        self.download(report, token, site="S2", status=409)
                        other = self.read(report, "S2")["snapshot"]
                        self.download(report, other, site="S2")
                        for invalid in ("", "a" * 63, "A" * 64, token + "&snapshot=" + token):
                            self.download(report, invalid, status=400)
                        for path in (report.query, report.export + "&snapshot=" + other):
                            self.api.request("operator", "/stations/S2/" + path, status=403)
                            if not demo:
                                self.api.request(self.api.reader, "/stations/S2/" + path, status=403)
                                self.api.request(None, "/stations/S2/" + path, status=401)
                        self.assertEqual(self.read(report)["snapshot"], token)
                self.download(YEAR, self.read(YEAR)["snapshot"], group="other", status=400)
                self.get("safety/stats?month=2025-01&includeSnapshot=bad", status=400)
                self.get("safety/stats?month=2025-01&includeSnapshot=1&includeSnapshot=1", status=400)

    def safety_rows(self, report, result):
        site = result["stationId"]
        query = report.query.removesuffix("&includeSnapshot=1")
        project = parse_qs(query.partition("?")[2]).get("project")
        plain = self.get(query, site)
        self.assertNotIn("snapshot", plain)
        self.assertNotIn("overview", plain)
        expected = dict(plain, snapshot=result["snapshot"])
        if not project:
            start, end = plain["startDate"], plain["endDate"]
            path = f"safety/overview?from={start}&to={end}&includeTicketDetails=1"
            expected["overview"] = self.get(path, site)
        self.assertEqual(result, expected)
        rows = self.download(report, result["snapshot"], site=site)
        metrics = test_safety_overview.METRICS
        counts = {r["指标"]: int(r["数量"]) for r in rows if r["行类型"] == "汇总"}
        self.assertEqual({label: counts[label] for label in metrics.values()},
                         {label: result[key] for key, label in metrics.items()})
        if project:
            self.assertEqual(len(counts), 7)
            self.assertTrue(all(TICKET_TIME not in r and r["筛选项目部"] == project[0] for r in rows))
        else:
            self.assertEqual(len(counts), 11)
            self.assertTrue(all(TICKET_TIME in r for r in rows))
        return [row for row in rows if row["行类型"] == "明细"]

    def test_authorized_station_project_and_assessment_rows_are_not_interchangeable(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                check, = self.get("safety/inspections?month=2026-11", "S2")
                project = safety("2026-11", check["project"])
                selected = self.read(project, "S2")
                self.assertEqual((selected["inspectionCount"], selected["closedCount"]), (1, 1))
                rows = self.safety_rows(project, selected)
                self.assertEqual({r["记录项目部"] for r in rows}, {check["project"]})
                self.assertEqual({r["编号"] for r in rows}, {check["id"], "S2-H1"})
                self.assertEqual(self.safety_rows(project, self.read(project)), [])
                self.download(project, selected["snapshot"], status=409)
                report = assessment(month="2026-11", kind="penalty", status="pending")
                first, second = self.read(report), self.read(report, "S2")
                self.assertEqual(first["penaltyFen"], second["penaltyFen"])
                row, = self.download(report, second["snapshot"], site="S2")
                self.assertEqual(row["记录编号"], second["records"][0]["id"])
                self.assertNotEqual(row["记录编号"], first["records"][0]["id"])
                self.download(report, second["snapshot"], status=409)

    def test_safety_ticket_details_follow_archive_day_and_keep_legacy_views(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                for month in ("2026-11", "2026-12"):
                    report = safety(month)
                    value = self.read(report)
                    rows = self.safety_rows(report, value)
                    tickets = value["overview"]["tickets"]
                    self.assertEqual(len(tickets), 4)
                    self.assertCountEqual(
                        [(r["编号"], r["业务日期"], r[TICKET_TIME]) for r in rows if r["指标"].endswith("票档案")],
                        [(t["id"], t["date"], t["completedAt"] or "未记录") for t in tickets])
                    self.assertEqual(any(t["completedAt"] == "2026-11-30T23:59:59+08:00" for t in tickets),
                                     month == "2026-12")
                    legacy = self.get("safety/export?month=" + month)
                    self.assertNotIn(TICKET_TIME, legacy)
                    reduced = Report(report.query, "safety/export?month=" + month)
                    self.download(reduced, value["snapshot"], status=409)
                    plain = self.get(f"safety/overview?from={value['startDate']}&to={value['endDate']}")
                    self.assertEqual(plain["tickets"], [
                        {k: t[k] for k in ("id", "title", "date", "type")} for t in tickets])

    def test_year_boundary_hazard_versions_in_station_and_project_reports(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                path = "safety/hazards"
                body = dict(project=PROJECT, owner="虚构甲组", location="虚构资料区", description="虚构清册缺页",
                            foundDate="2024-12-31", dueDate="2025-01-08")
                hazard = self.save(path, body, "hazard", "登记隐患")
                path += "/" + hazard["id"]
                reports = [safety(period, scope) for period in (WEEK, DECEMBER, JANUARY) for scope in (None, PROJECT)]
                initial = {r: self.read(r) for r in reports}
                for report, value in initial.items():
                    january = value["period"] == JANUARY
                    self.assertEqual((value["hazardCount"], value["openAtStart"], value["openAtEnd"]),
                                     (0, 1, 1) if january else (1, 0, 1))
                    rows = self.safety_rows(report, value)
                    self.assertEqual({(r["编号"], r["版本"]) for r in rows}, {(hazard["id"], "1")})
                other = safety(WEEK, PROJECT + "分部")
                untouched = self.read(other)
                for owner in ("虚构乙组", body["owner"]):
                    update = dict(version=hazard["version"], reason="虚构调整", owner=owner)
                    hazard = self.save(path, update, "hazard", "调整整改安排", method="PUT")
                self.assertEqual(hazard["owner"], body["owner"])
                versions = {}
                for report, old in initial.items():
                    value = self.stale(report, old)
                    self.assertEqual(dict(old, snapshot=value["snapshot"]), value)
                    rows = self.safety_rows(report, value)
                    self.assertEqual({(r["编号"], r["版本"]) for r in rows}, {(hazard["id"], "3")})
                    versions[report] = value
                details = self.get("safety/stats/details?" + urlencode(dict(week=WEEK, project=PROJECT,
                                                                          metric="hazardCount")))
                self.assertEqual([(d["id"], d["version"]) for d in details], [(hazard["id"], 3)])
                for action, role, label, state in (("submit", "operator", "提交整改结果", "待复查"),
                                                   ("archive", "reviewer", "隐患销号", "已销号")):
                    change = dict(action=action, note="虚构整改回执", version=hazard["version"])
                    hazard = self.save(path + "/actions", change, "hazard", label, role)
                    for report in (safety(WEEK), safety(WEEK, PROJECT), safety(DECEMBER), safety(DECEMBER, PROJECT)):
                        value = self.stale(report, versions[report])
                        rows = self.safety_rows(report, value)
                        found, = [r for r in rows if r["指标"] == "发现隐患"]
                        self.assertEqual((found["当前状态"], found["版本"]), (state, str(hazard["version"])))
                        versions[report] = value
                self.assertEqual(self.read(other), untouched)
                self.download(other, untouched["snapshot"])

    def test_event_correction_back_to_original_values_still_invalidates_station_download(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                project = safety(WEEK, PROJECT)
                excluded = self.read(project)
                path = "equipment/events"
                body = dict(project=PROJECT, type="other", occurredAt="2024-12-31T23:59:59+08:00",
                            description="虚构跨年记录")
                event = self.save(path, body, "event", "登记不安全事件")
                reports = [safety(period) for period in (WEEK, DECEMBER, JANUARY)]
                initial = {r: self.read(r) for r in reports}
                for report, view in initial.items():
                    kind, start, end = test_safety_overview.period_bounds(view["period"])
                    self.assertEqual((view["periodType"], view["startDate"], view["endDate"]), (kind, start, end))
                path += "/" + event["id"]
                previous = initial
                for stamp in ("2025-01-01T00:00:00+08:00", body["occurredAt"]):
                    update = dict(version=event["version"], occurredAt=stamp, reason="虚构日期核对")
                    event = self.save(path, update, "event", "更正不安全事件", method="PUT")
                    current = {}
                    for report in reports:
                        current[report] = value = self.stale(report, previous[report])
                        expected = [(event["id"], stamp[:10])] if value["period"] in (WEEK, stamp[:7]) else []
                        self.assertEqual([(e["id"], e["date"]) for e in value["overview"]["events"]], expected)
                        rows = self.safety_rows(report, value)
                        self.assertEqual([(r["编号"], r["业务日期"]) for r in rows if r["指标"] == "不安全事件"],
                                         expected)
                    self.assertEqual(self.read(project), excluded)
                    self.download(project, excluded["snapshot"])
                    previous = current
                for report in (safety(WEEK), safety(DECEMBER)):
                    # 概览与导出均未列示事件版本，改回原值后仍需拒绝旧快照。
                    self.assertEqual(dict(initial[report], snapshot=current[report]["snapshot"]), current[report])
                    self.download(report, initial[report]["snapshot"], status=409)
                self.assertEqual(current[safety(JANUARY)], initial[safety(JANUARY)])

    def register(self, item, month, kind, fen):
        body = dict(itemId=item["id"], month=month, kind=kind, value=7, amountFen=fen, note="虚构奖惩登记")
        return self.save("assessments", body, "assessment", "登记考核奖惩")

    def check_details(self, report, view, entries):
        self.assertEqual([(r["id"], r["version"]) for r in view["records"]],
                         [(r["id"], r["version"]) for r in entries])
        rows = self.download(report, view["snapshot"])
        self.assertEqual([(r["记录编号"], r["考核月份"], r["金额（元）"], r["处理状态"], r["版本"]) for r in rows],
                         [(r["id"], r["month"], test_assessment_link.yuan(r["amountFen"]),
                           test_assessment_link.STATUSES[r["status"]], str(r["version"])) for r in entries])

    def check_groups(self, report, annual, entries):
        self.assertEqual(annual["total"], test_assessment_link.totals(entries))
        for group, column in (("month", "考核月份"), ("unit", "考核单位")):
            rows = self.download(report, annual["snapshot"], group=group)
            keys = sorted({r["unit"] for r in entries}) if group == "unit" else [
                f"{annual['year']}-{i:02}" for i in range(annual.get("startMonth", 1), annual.get("endMonth", 12) + 1)]
            groups = [{group: key, **test_assessment_link.totals([r for r in entries if r[group] == key])}
                      for key in keys]
            self.assertEqual(annual[group + "s"], groups)
            total = "全年合计" if annual["periodType"] == "year" else "区间合计"
            self.assertEqual([(r[column], r["奖励金额（元）"], r["惩罚金额（元）"], int(r["待处理笔数"]),
                               int(r["已确认笔数"]), int(r["合计笔数"])) for r in rows],
                             [(r.get(group, total), test_assessment_link.yuan(r["rewardFen"]),
                               test_assessment_link.yuan(r["penaltyFen"]), r["pendingCount"],
                               r["confirmedCount"], r["count"]) for r in [*groups, annual["total"]]])

    def assessment_changes(self, previous_database):
        first, second = self.read(DETAILS)["items"][:2]
        filtered = assessment(month=DECEMBER, kind="penalty", status="pending", unit=first["unit"])
        span = assessment(year="2024", startMonth=11, endMonth=12)
        next_year = assessment(annual=True, year="2025")
        reports = (filtered, span, DETAILS, RANGE, YEAR)
        empty = {report: self.read(report) for report in reports}
        self.check_details(filtered, empty[filtered], [])
        self.check_groups(YEAR, empty[YEAR], [])
        award = self.register(second, "2024-01", "reward", 1)
        self.assertEqual(self.read(RANGE), empty[RANGE])
        self.assertEqual(self.read(filtered), empty[filtered])
        original = self.register(first, DECEMBER, "penalty", 34567)
        before = {report: self.stale(report, empty[report]) for report in reports}
        self.check_details(filtered, before[filtered], [original])
        self.check_groups(YEAR, before[YEAR], [award, original])
        # 两个独立临时库各有同额同状态的虚构记录。年报两种分组完全相同，编号不同。
        if previous_database:
            old_id, old_annual = previous_database
            self.assertNotEqual(old_id, original["id"])
            self.assertEqual(dict(old_annual, snapshot=before[YEAR]["snapshot"]), before[YEAR])
            self.assertEqual(self.stale(YEAR, old_annual), before[YEAR])
        boundary = self.register(first, JANUARY, "penalty", 34567)
        future = self.read(next_year)
        self.check_groups(next_year, future, [boundary])
        self.assertEqual({report: self.read(report) for report in reports}, before)
        action = "assessments/" + original["id"] + "/confirm"
        confirm = dict(version=1, note="虚构确认")
        self.api.send(action, confirm, 403)
        confirmed = self.save(action, confirm, "assessment", "确认考核奖惩", "reviewer")
        approved = {report: self.stale(report, before[report]) for report in reports}
        self.check_details(filtered, approved[filtered], [])
        self.check_groups(YEAR, approved[YEAR], [award, confirmed])
        replacement = self.register(first, DECEMBER, "penalty", 34567)
        current = {report: self.stale(report, approved[report]) for report in reports}
        self.assertNotEqual(original["id"], replacement["id"])
        self.assertEqual(current[filtered]["penaltyFen"], before[filtered]["penaltyFen"])
        self.download(filtered, before[filtered]["snapshot"], status=409)
        self.check_details(filtered, current[filtered], [replacement])
        self.check_details(span, current[span], [replacement, confirmed])
        self.check_details(DETAILS, current[DETAILS], [replacement, confirmed, award])
        self.check_groups(RANGE, current[RANGE], [replacement, confirmed])
        self.check_groups(YEAR, current[YEAR], [replacement, confirmed, award])
        self.assertEqual(self.read(next_year), future)
        return current, (original["id"], before[YEAR])

    def test_assessment_same_amount_replacement_and_annual_groups_after_confirmation(self):
        previous_database = None
        for demo in (True, False):
            with self.subTest(demo=demo):
                with self.api.station(demo):
                    current, previous_database = self.assessment_changes(previous_database)
                with self.api.service(demo=demo):
                    for report, view in current.items():
                        self.assertEqual(self.api.send(report.query, role="reviewer"), view)
                        self.api.send(report.export + "&snapshot=" + view["snapshot"], role="reviewer")


if __name__ == "__main__":
    unittest.main()
