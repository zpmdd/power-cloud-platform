"""虚构周月报的统计、明细版本和下载范围核对。"""
import json
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlencode, urlsplit

import domain
from modules import equipment, safety, tickets
from modules.safety.test_safety_reports import ReportFixture
from server import route


PROJECT = "示例一部（虚构）"


class SnapshotTest(ReportFixture):
    def report(self, query, sid="S1", role="manager"):
        return self.get("stats?includeSnapshot=1&" + query, sid, role)

    def download(self, query, token, sid="S1", role="manager"):
        details = "" if "project=" in query else "includeTicketDetails=1&"
        return self.get(f"export?{details}snapshot={token}&{query}", sid, role)

    def conflict(self, query, token, sid="S1"):
        with self.assertRaises(domain.Problem) as caught:
            self.download(query, token, sid)
        self.assertEqual(caught.exception.status, 409)
        self.assertIn("刷新", str(caught.exception))

    def test_station_and_project_match_legacy_json_and_csv_exactly(self):
        self.sources()
        with patch.object(domain, "now", return_value="2026-11-30T12:00:00+08:00"):
            domain.change_task(self.db, "S1", None, "operator", dict(planId="S1-P1"))
        self.db.execute("PRAGMA query_only=ON")
        for sid, role in (("S1", "operator"), ("S1", "reviewer"), ("S2", "manager")):
            for query in ("", "month=2026-11", "week=2026-W49", "week=2025-W01",
                          "month=2026-11&project=" + PROJECT, "week=2026-W49&project=空项目（虚构）"):
                with self.subTest(sid=sid, role=role, query=query):
                    plain = self.get("stats?" + query, sid, role)
                    self.assertEqual(self.get("stats?includeSnapshot=0&" + query, sid, role), plain)
                    actual = self.report(query, sid, role)
                    token = actual.pop("snapshot")
                    self.assertRegex(token, r"^[a-f0-9]{64}$")
                    if "project=" not in query:
                        expected = self.get("overview?from=" + plain["startDate"] + "&to=" +
                                            plain["endDate"] + "&includeTicketDetails=1", sid, role)
                        self.assertEqual(actual.pop("overview"), expected)
                    self.assertEqual(actual, plain)
                    details = "" if "project=" in query else "includeTicketDetails=1&"
                    self.assertEqual(self.download(query, token, sid, role),
                                     self.get("export?" + details + query, sid, role))
        self.assertEqual(self.report(""), self.report("month=2026-11"))

    def test_empty_legacy_database_binds_station_period_project_and_columns(self):
        self.db.execute("PRAGMA query_only=ON")
        week = "week=2025-W01"
        empty = self.report(week)
        self.assertEqual(empty["startDate"], "2024-12-30")
        self.assertEqual(empty["overview"], self.get("overview?from=2024-12-30&to=2025-01-05&includeTicketDetails=1"))
        token = empty["snapshot"]
        self.assertEqual(self.download(week, token), self.get("export?" + week + "&includeTicketDetails=1"))
        selected = week + "&" + urlencode(dict(project="示例 甲/乙（虚构）"))
        other = week + "&" + urlencode(dict(project="示例 甲:乙（虚构）"))
        project = self.report(selected)["snapshot"]
        for query in ("month=2024-12", "week=2025-W02", selected):
            self.conflict(query, token)
        self.conflict(week, token, "S2")
        self.conflict(other, project)
        self.conflict(week, project)
        self.assertEqual(self.download(selected, project), self.get("export?" + selected))
        with self.assertRaises(domain.Problem) as caught:
            self.get(f"export?{week}&snapshot={token}")
        self.assertEqual(caught.exception.status, 409)

    def test_only_stats_and_export_accept_their_own_option_once(self):
        valid = self.report("")["snapshot"]
        paths = ["stats?snapshot=" + valid, "export?includeSnapshot=1",
                 "stats/details?metric=inspectionCount&includeSnapshot=1",
                 "overview?from=2026-11-01&to=2026-11-30&includeSnapshot=1"]
        paths.extend("stats?includeSnapshot=" + value for value in ("", "2", "%201", "01", "1&includeSnapshot=1"))
        paths.extend("export?snapshot=" + value for value in
                     ("", "a" * 63, "A" * 64, "z" * 64, "%20" + valid, valid + "&snapshot=" + valid))
        for path in paths:
            with self.subTest(path=path), self.assertRaises(domain.Problem) as caught:
                self.get(path)
            self.assertEqual(caught.exception.status, 400)
            self.assertTrue(str(caught.exception))
        for path in ("stats?includeSnapshot=1", "export?includeTicketDetails=1&snapshot=" + valid):
            url = urlsplit("/api/stations/S2/safety/" + path)
            for role, scope in (("manager", ["S1"]), ("operator", None), ("reviewer", None)):
                with self.assertRaises(domain.Problem) as caught:
                    route(self.db, "GET", url, role, {}, allowed_stations=scope)
                self.assertEqual(caught.exception.status, 403)

    def test_archive_changes_station_and_selected_project_but_not_other_scopes(self):
        self.sources()
        path = ["hazards", "S1-H1", "actions"]
        queries = [period + suffix for period in ("month=2026-11", "week=2026-W45")
                   for suffix in ("", "&project=" + PROJECT)]
        others = (("month=2026-10", "S1"), ("week=2026-W45&project=其他（虚构）", "S1"),
                  ("month=2026-11", "S2"))
        with patch.object(safety, "now", return_value="2026-11-05T15:30:00+08:00"):
            safety.handle(self.db, "POST", "S1", path, {}, "operator",
                          dict(action="submit", version=1, note="已整改（虚构）"))
            before = {q: self.report(q) for q in queries}
            unrelated = [self.report(q, sid) for q, sid in others]
            safety.handle(self.db, "POST", "S1", path, {}, "reviewer", dict(action="archive", version=2))
        for query, old in before.items():
            self.assertEqual((old["closedCount"], old["openAtEnd"]), (0, 1))
            self.conflict(query, old["snapshot"])
            current = self.report(query)
            self.assertEqual((current["closedCount"], current["openAtEnd"]), (1, 0))
            self.assertIn("已销号", self.download(query, current["snapshot"])[2])
        self.assertEqual([self.report(q, sid) for q, sid in others], unrelated)

    def test_hazard_version_changes_even_when_project_counts_and_owner_return_to_original(self):
        query = "week=2026-W45&project=" + PROJECT
        before = self.report(query)
        original = self.get("hazards/S1-H1")
        for version, owner in enumerate(("示例值班组（虚构）", original["owner"]), 1):
            safety.handle(self.db, "PUT", "S1", ["hazards", original["id"]], {}, "operator",
                          dict(version=version, owner=owner, reason="调整安排（虚构）"))
        token = before.pop("snapshot")
        self.assertEqual(self.get("stats?" + query), before)
        self.conflict(query, token)
        fresh = self.report(query)["snapshot"]
        _, rows = self.exported(query + "&snapshot=" + fresh)
        self.assertEqual({r["版本"] for r in rows if r["编号"] == original["id"]}, {"3"})

    def test_legacy_event_project_affects_export_without_adding_public_fields(self):
        self.sources()
        event = self.event("2026-11-30T13:00:00")
        query = "week=2026-W49"
        # 无版本的旧事件仅变更项目部。页面概览仍相同，CSV 中的记录项目部已不同。
        old = dict(description=event["description"], occurredAt=event["occurredAt"], status=event["status"])
        reports = []
        for project in (PROJECT, "其他（虚构）"):
            self.db.execute("UPDATE equipment_records SET data=? WHERE station='S1' AND kind='events' AND id=?",
                            (json.dumps(dict(old, project=project)), event["id"]))
            report = self.report(query)
            reports.append(report)
            self.assertIn(project, self.download(query, report["snapshot"])[2])
        self.assertEqual(reports[0]["overview"], reports[1]["overview"])
        self.conflict(query, reports[0]["snapshot"])

    def test_event_correction_and_patrol_resubmission_cannot_reuse_identical_csv(self):
        self.sources()
        query = "week=2026-W49"
        selected = query + "&project=" + PROJECT
        project = self.report(selected)
        event = self.event("2026-11-30T13:00:00")
        with patch.object(domain, "now", return_value="2026-11-30T13:15:00+08:00"):
            task = domain.change_task(self.db, "S1", None, "operator", dict(planId="S1-P1"))
            domain.change_task(self.db, "S1", task["id"], "operator",
                               dict(version=1, action="submit", note="检查记录（虚构）"))
        before = self.report(query)
        original = self.download(query, before["snapshot"])
        with patch.object(equipment, "now", return_value="2026-12-08T09:00:00+08:00"):
            for version, name in enumerate(("临时项目（虚构）", PROJECT), 1):
                equipment.handle(self.db, "PUT", "S1", ["events", event["id"]], {}, "operator",
                                 dict(version=version, project=name, reason="更正项目（虚构）"))
                current = self.report(query)
                self.assertEqual(current["overview"], before["overview"])
                self.conflict(query, before["snapshot"])
                self.assertIn(name, self.download(query, current["snapshot"])[2])
        self.assertEqual(self.download(query, current["snapshot"]), original)
        with patch.object(domain, "now", return_value="2026-12-09T13:00:00+08:00"):
            for version, role, action in ((2, "reviewer", "return"), (3, "operator", "submit")):
                domain.change_task(self.db, "S1", task["id"], role,
                                   dict(version=version, action=action, note="检查记录（虚构）"))
        self.conflict(query, current["snapshot"])
        latest = self.report(query)
        self.assertEqual(latest["overview"], before["overview"])
        self.assertEqual(self.download(query, latest["snapshot"]), original)
        self.assertEqual(self.report(selected), project)

    def test_ticket_changes_affect_archive_period_only_and_skip_project_reads(self):
        self.sources()
        december, november = "month=2026-12", "month=2026-11"
        selected = december + "&project=" + PROJECT
        with patch.object(tickets, "archived_between", wraps=tickets.archived_between) as read:
            project = self.report(selected)
            self.download(selected, project["snapshot"])
            read.assert_not_called()
            archived = self.report(december)
            read.assert_called_once_with(self.db, "S1", "2026-12-01", "2026-12-31")
            self.download(december, archived["snapshot"])
            self.assertEqual(read.call_count, 2)
        completed = self.report(november)
        # 只在测试中替换虚构票据的补充资料，原始归档编号、日期和总数均不变。
        sample = tickets.SAMPLES["S1", "S1-O-20261218"]
        for changes in (dict(completedAt="2026-11-30T23:59:58+08:00"), dict(project="其他（虚构）"),
                        dict(status="voided", completedAt=None)):
            with self.subTest(changes=changes), patch.dict(sample, changes):
                self.conflict(december, archived["snapshot"])
                self.assertEqual(self.report(november), completed)
                self.assertEqual(self.report(selected), project)
                fresh = self.report(december)
                self.assertNotEqual(fresh["overview"]["tickets"], archived["overview"]["tickets"])
                self.assertEqual(self.download(december, fresh["snapshot"]),
                                 self.get("export?month=2026-12&includeTicketDetails=1"))

    def test_single_read_transaction_protects_stats_and_export_during_external_commit(self):
        self.sources()
        self.db.commit()
        query = "month=2026-11"
        current = self.report(query)
        expected = self.download(query, current["snapshot"])
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "report.sqlite"
            with closing(sqlite3.connect(path)) as reader, closing(sqlite3.connect(path)) as writer:
                self.db.backup(reader)
                reader.execute("PRAGMA journal_mode=WAL")
                reader.execute("PRAGMA query_only=ON")
                # 路由已开始读取检查和隐患，此时由另一连接提交事件。
                def insert_event(*args, **kwargs):
                    with writer, patch.object(equipment, "now", return_value="2026-12-02T08:00:00+08:00"):
                        equipment.handle(writer, "POST", "S1", ["events"], {}, "operator", dict(
                            description="并发登记（虚构）", project=PROJECT, type="other",
                            occurredAt="2026-11-27T23:00:00+08:00"))
                    return safety.overview(*args, **kwargs)

                with patch.object(self, "db", reader):
                    reader.execute("BEGIN")
                    with patch.object(safety.reports, "overview", side_effect=insert_event) as read:
                        self.assertEqual(self.report(query), current)
                        read.assert_called_once()
                    self.assertTrue(reader.in_transaction)
                    self.assertEqual(self.download(query, current["snapshot"]), expected)
                    reader.commit()
                    self.conflict(query, current["snapshot"])
                    self.assertEqual(len(self.report(query)["overview"]["events"]), 4)
