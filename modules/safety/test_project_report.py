"""仅用内存中的虚构记录核对项目周月报及导出。"""
import csv
import io
import unittest

from modules.safety.project_report import project_csv, project_rows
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
            dict(stationId="demo", id="one", type="fire", project=group, occurredAt="2026-11-30T09:00:00+08:00"),
            dict(stationId="demo", id="two", type="person", project="虚构项目乙", occurredAt="2026-12-06T15:00:00+08:00"),
        ]
        rows = {row["project"]: row for row in project_rows("demo", dates, records, events)}
        self.assertEqual(rows[group]["inspectors"], ["虚构检查组"])
        self.assertEqual(rows[group]["hazardCount"], 2)
        self.assertEqual((rows[group]["linkedCount"], rows[group]["linkedClosed"]), (1, 1))
        self.assertEqual(rows[group]["eventCounts"], {"person": 0, "equipment": 0, "fire": 1})
        self.assertEqual(rows["虚构项目乙"]["eventCounts"]["person"], 1)

    def test_month_csv(self):
        dates = period({"month": "2026-12"})
        item = dict(id="entry", kind="inspections", project="虚构项目乙", version=2, inspector="虚构检查组")
        rows = project_rows("demo", dates, [("inspectionCount", item)], [])
        _, mime, text = project_csv("demo", dates, rows)
        self.assertEqual(mime, "text/csv")
        header, values = csv.reader(io.StringIO(text.lstrip("\ufeff")))
        self.assertEqual(len(header), len(values))
        data = dict(zip(header, values))
        self.assertEqual(data["项目部"], "虚构项目乙")
        self.assertEqual(data["周期"], dates["period"])
        self.assertEqual(data["检查人员"], "虚构检查组")
        self.assertEqual(data["安全生产检查（实际检查日）"], "1")
        self.assertEqual(data["火灾事故（次）"], "未采集")
        self.assertEqual(data["电气第一种工作票 · 合格率（%）"], "未采集")
