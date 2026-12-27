"""仅用内存中的虚构记录核对项目周月报及导出。"""
import csv
import io
import unittest

from modules.safety.project_report import project_csv, project_period, project_rows, project_scope
from modules.safety.reports import period


class ProjectReportTests(unittest.TestCase):
    def test_week(self):
        dates = period({"week": "2026-W49"})
        group = "虚构项目甲"
        records = [
            ("inspectionCount", dict(id="check", kind="inspections", project=group,
                                     inspector="虚构检查组", version=2)),
            ("hazardCount", dict(id="linked", kind="hazards", project=group,
                                 inspectionId="check", version=3)),
            ("hazardCount", dict(id="independent", kind="hazards", project=group, version=1)),
            ("closedCount", dict(id="linked", kind="hazards", project=group, version=3)),
            ("openAtEnd", dict(id="independent", kind="hazards", project=group, version=1)),
        ]
        events = [
            dict(stationId="demo", id="one", type="fire", project=group, accidentType="traffic",
                 occurredAt="2026-11-29T16:00:00Z"),
            dict(stationId="demo", id="two", type="person", project="虚构项目乙", occurredAt="2026-12-06T15:00:00+08:00"),
            dict(stationId="demo", id="three", type="other", project=group, accidentType="equipment",
                 occurredAt="2026-12-06T23:59:00+08:00"),
        ]
        org = dict(productionDepartment="虚构生产部", project=group)
        rows = {row["project"]: row for row in project_rows("demo", dates, records, events, organization=org)}
        self.assertEqual(project_scope({"productionDepartment": "虚构生产部"}, org), group)
        self.assertEqual(rows[group]["productionDepartment"], "虚构生产部")
        self.assertIsNone(rows["虚构项目乙"]["productionDepartment"])
        self.assertEqual(rows[group]["accidentCounts"], {"traffic": 1, "equipment": 1})
        self.assertEqual(rows["虚构项目乙"]["accidentCounts"], {})
        self.assertEqual(rows[group]["inspectors"], ["虚构检查组"])
        self.assertEqual(rows[group]["hazardCount"], 2)
        self.assertEqual((rows[group]["linkedCount"], rows[group]["linkedClosed"]), (1, 1))
        self.assertEqual(rows[group]["eventCounts"], {"person": 0, "equipment": 0, "fire": 1})
        self.assertEqual(rows["虚构项目乙"]["eventCounts"]["person"], 1)

    def test_month_csv(self):
        dates = period({"month": "2026-12"})
        item = dict(id="entry", kind="inspections", project="虚构项目乙", version=2, inspector="虚构检查组")
        org = dict(productionDepartment="虚构生产部", project=item["project"])
        archives = [
            dict(stationId="demo", id=f"demo-{i}", project=item["project"], type="work", subtype="电气第二种工作票",
                 archivedOn="2026-12-08", businessStatus="已完成", qualified=value, remark="虚构说明")
            for i, value in enumerate([True, False, None])
        ]
        archives.append(dict(stationId="demo", id="wind", project=item["project"], type="work", subtype="风机工作票",
                             archivedOn="2026-12-09", qualified=None))
        events = [dict(stationId="demo", id=kind, type="other", accidentType=kind, project=item["project"],
                       occurredAt="2026-12-07T13:00:00+08:00") for kind in ("person", "fire")]
        rows = project_rows("demo", dates, [("inspectionCount", item)], events, organization=org, archives=archives)
        _, mime, text = project_csv("demo", dates, rows)
        self.assertEqual(mime, "text/csv")
        header, values = csv.reader(io.StringIO(text.lstrip("\ufeff")))
        self.assertEqual(len(header), len(values))
        data = dict(zip(header, values))
        self.assertEqual(data["项目部"], "虚构项目乙")
        self.assertEqual(data["周期"], dates["period"])
        self.assertEqual(data["检查人员"], "虚构检查组")
        self.assertEqual(data["安全生产检查（实际检查日）"], "1")
        self.assertEqual(data["生产部"], "虚构生产部")
        self.assertEqual(data["火灾事故（次）"], "1")
        self.assertEqual(data["人身事故（次）"], "1")
        self.assertEqual(data["设备事故（次）"], "未采集")
        self.assertEqual(data["电气第一种工作票 · 合格率（%）"], "未采集")
        self.assertEqual(data["电气第二种工作票 · 数量（份）"], "3")
        self.assertEqual(data["电气第二种工作票 · 已判定（份）"], "2")
        self.assertEqual(data["电气第二种工作票 · 判定未提供（份）"], "1")
        self.assertEqual(data["电气第二种工作票 · 合格率（%）"], "50.00")
        self.assertEqual(data["风机工作票 · 数量（份）"], "1")
        self.assertEqual(data["风机工作票 · 合格率（%）"], "未提供")

    def test_weekly_ticket_projects(self):
        dates = period({"week": "2026-W49"})
        org = dict(productionDepartment="虚构生产部", project="虚构项目甲")
        first = dict(stationId="demo", id="a", type="work", subtype="电气第一种工作票", project="虚构项目甲",
                     archivedOn="2026-11-30", completedAt="2026-11-30T08:00:00+08:00", qualified=False)
        second = dict(first, id="b", project="虚构项目乙", archivedOn="2026-12-06", qualified=True)
        rows = project_rows("demo", dates, [], [], organization=org, archives=[first, second])
        by_name = {row["project"]: row for row in rows}
        selected = by_name[project_scope(org, org)]
        self.assertEqual(selected["ticketCounts"]["电气第一种工作票"],
                         dict(count=1, judged=1, qualified=0, rate="0.00"))
        self.assertEqual(by_name["虚构项目乙"]["ticketCounts"]["电气第一种工作票"]["rate"], "100.00")
        self.assertIsNone(by_name["虚构项目乙"]["productionDepartment"])
        scoped = project_rows("demo", dates, [], [], organization=org, archives=[first])
        self.assertEqual(selected["snapshot"], scoped[0]["snapshot"])

    def test_weekly_operation_tickets(self):
        week = project_period({"week": "2026-W49"})
        self.assertEqual(week["ticketColumns"], ("电气第一种工作票", "电气第二种工作票", "风机工作票", "操作票"))
        first = dict(stationId="demo", id="a", project="虚构甲", type="operation", subtype=None,
                     archivedOn="2026-11-30", status="archived", qualified=True)
        last = dict(first, id="b", archivedOn="2026-12-06", subtype="模拟操作票", qualified=False)
        voided = dict(last, id="c", status="voided", qualified=None)
        pending = dict(last, id="d", project="虚构乙", qualified=None)
        work = dict(last, id="e", project="虚构丙", type="work", subtype="风机工作票")
        archives = [first, first, last, voided, pending, work, dict(last, id="f", project=None)]
        rows = project_rows("demo", week, [], [], archives=archives)
        by_name = {row["project"]: row for row in rows}
        self.assertEqual(set(by_name), {"虚构甲", "虚构乙", "虚构丙"})
        self.assertEqual(by_name["虚构甲"]["operationTickets"], dict(count=3, judged=2, qualified=1, rate="50.00"))
        self.assertEqual(by_name["虚构乙"]["operationTickets"], dict(count=1, judged=0, qualified=None, rate=None))
        self.assertIsNone(by_name["虚构丙"]["operationTickets"])
        self.assertEqual(by_name["虚构丙"]["ticketCounts"]["风机工作票"]["rate"], "0.00")
        updated = project_rows("demo", week, [], [], archives=[dict(pending, remark="虚构补记")])[0]
        self.assertEqual(updated["operationTickets"], by_name["虚构乙"]["operationTickets"])
        self.assertNotEqual(updated["snapshot"], by_name["虚构乙"]["snapshot"])

        text = project_csv("demo", week, rows)[2]
        exported = {r["项目部"]: r for r in csv.DictReader(io.StringIO(text.lstrip("\ufeff")))}
        main = exported["虚构甲"]
        self.assertEqual(list(main).index("操作票 · 数量（份）"), list(main).index("风机工作票 · 合格率（%）") + 1)
        self.assertEqual([v for k, v in main.items() if k.startswith("操作票 · ")], ["3", "50.00", "1", "2", "1"])
        self.assertEqual(exported["虚构乙"]["操作票 · 合格率（%）"], "未提供")
        self.assertEqual(exported["虚构丙"]["操作票 · 数量（份）"], "未采集")

        month = project_period({"month": "2026-12"})
        monthly = project_rows("demo", month, [], [], archives=archives)
        self.assertEqual(monthly, project_rows("demo", month, [], [], archives=[work]))
        self.assertNotIn("ticketColumns", month)
        self.assertNotIn("operationTickets", monthly[0])
        self.assertNotIn("操作票", project_csv("demo", month, monthly)[2])
