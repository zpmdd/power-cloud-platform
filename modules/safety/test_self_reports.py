"""用虚构记录在内存核对自述、项目期间及导出，不访问数据库。"""
import csv
import io
import json
import unittest

from modules.safety import _plan, _record_action, _register
from modules.safety.project_report import project_csv, project_rows
from modules.safety.reports import _report_items, period


def summarize(records, **filters):
    dates = period(filters)
    stored = [(kind, json.dumps(entry)) for kind, entry in records]
    items = _report_items(stored, "demo", dates, None, with_links=True)
    rows = project_rows("demo", dates, items, [])
    text = project_csv("demo", dates, rows)[2]
    exported = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    return {r["project"]: r for r in rows}, {r["项目部"]: r for r in exported}


class SelfReportTests(unittest.TestCase):
    def test_check_week(self):
        records = []
        for ident, project, day, counts in [
            ("one", "虚构甲", "2026-11-30", dict(problemCount=3, rectifiedCount=0)),
            ("two", "虚构甲", "2026-12-06", dict(problemCount=2)),
            ("three", "虚构乙", "2026-12-06", dict(rectifiedCount=1)),
        ]:
            entry = _plan("demo", ident, dict(project=project, plannedDate="2026-11-27",
                                              unit="虚构检查组", content="虚构检查"), "2026-11-25T08:00:00+08:00")
            _record_action(entry, "execute", "operator", "executed",
                           dict(checkedDate=day, note="虚构结果", **counts), "2026-12-07T08:00:00+08:00")
            self.assertEqual(entry["version"], 2)
            for key, value in counts.items():
                self.assertEqual(entry["history"][-1][key], value)
            records.append(("inspections", entry))
        rows, exported = summarize(records, week="2026-W49")
        self.assertEqual(rows["虚构甲"]["inspectionCount"], 2)
        self.assertEqual(rows["虚构甲"]["rectifiedReports"], 1)
        self.assertEqual(exported["虚构甲"]["发现问题数量"], "5")
        self.assertEqual(exported["虚构甲"]["整改数量"], "0")
        self.assertEqual(exported["虚构乙"]["发现问题数量"], "未采集")
        self.assertEqual(exported["虚构乙"]["整改数量"], "1")

    def test_completion_month(self):
        hazard = _register("demo", "demo-h", dict(project="虚构甲", location="虚构区域", description="虚构记录",
                           owner="虚构小组", foundDate="2026-10-16", dueDate="2026-12-07"), "2026-10-16T08:00:00+08:00")
        _record_action(hazard, "submit", "operator", "submitted",
                       dict(note="虚构整改", completedAt="2026-11-30T22:30"), "2026-12-01T08:00:00+08:00")
        self.assertIsNone(hazard["archivedAt"])
        self.assertEqual(hazard["history"][-1]["completedAt"], "2026-11-30T22:30:00+08:00")
        records = [("hazards", hazard)]
        rows, exported = summarize(records, month="2026-11")
        self.assertEqual(rows["虚构甲"]["hazardCompletions"], [dict(id="demo-h", completedAt=hazard["completedAt"])])
        self.assertEqual(rows["虚构甲"]["submissionCount"], 0)
        self.assertIn(hazard["completedAt"], exported["虚构甲"]["隐患实际完成时间（最近一次自述，东八区，含编号）"])
        december, _ = summarize(records, month="2026-12")
        self.assertEqual(december["虚构甲"]["submissionCount"], 1)
        self.assertEqual(december["虚构甲"]["hazardCompletions"], [])

    def test_optional_resubmission(self):
        entry = _register("demo", "demo-r", dict(project="虚构乙", location="虚构区域", description="虚构记录",
                          owner="虚构小组", foundDate="2026-11-30", dueDate="2026-12-07"), "2026-11-30T08:00:00+08:00")
        _record_action(entry, "submit", "operator", "submitted",
                       dict(note="虚构整改", completedAt="2026-12-01T07:45:10+08:00"), "2026-12-01T08:00:00+08:00")
        _record_action(entry, "return", "reviewer", "returned", dict(note="虚构补充说明"), "2026-12-01T09:00:00+08:00")
        _record_action(entry, "submit", "operator", "submitted", dict(note="虚构补充"), "2026-12-01T10:00:00+08:00")
        self.assertEqual(entry["history"][1]["completedAt"], "2026-12-01T07:45:10+08:00")
        self.assertNotIn("completedAt", entry)
        self.assertEqual(entry["version"], 4)
        rows, _ = summarize([("hazards", entry)], week="2026-W49")
        self.assertEqual(rows["虚构乙"]["hazardCompletions"], [])
        self.assertEqual(rows["虚构乙"]["submissionCount"], 2)
