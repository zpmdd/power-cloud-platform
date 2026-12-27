"""仅用内存里的虚构月表核对所属年与原有月度口径。"""
import csv
import io
import unittest

from domain import report_snapshot
from modules import checklists


def sample(month, status="submitted"):
    item = dict(id="example-item", name="虚构目录核对", version=1, categoryId="example-group",
                category="虚构类别", categoryVersion=1, result="ok", note="")
    return dict(id="example-" + month, stationId="demo", month=month, project="虚构项目部",
                status=status, version=1, templateVersion=2, items=[item],
                submittedAt="2027-02-03T08:00:00+08:00" if status == "submitted" else None)


class HistoryYearTest(unittest.TestCase):
    def test_year_uses_report_month_for_summary_and_snapshot_csv(self):
        records = [sample("2027-01"), sample("2026-12"), sample("2026-06", "draft"),
                   sample("2026-01"), sample("2025-12")]
        filters = checklists._report_filters(dict(year=["2026"], project=["虚构项目部"], q=["目录"]))
        view = checklists.history_view("demo", records, filters)
        self.assertEqual(view["year"], "2026")
        self.assertEqual(view["options"]["months"], ["2026-12", "2026-06", "2026-01"])
        self.assertEqual([r["month"] for r in view["reports"]], view["options"]["months"])
        self.assertEqual(view["reports"][0]["matchingItems"], records[1]["items"])
        summary = view["summary"]
        self.assertEqual((summary["reportCount"], summary["total"], summary["ok"]), (2, 2, 2))
        group, = summary["categories"]
        self.assertEqual([r["month"] for r in group["reports"]], ["2026-12", "2026-01"])
        name, _, text = checklists.export_csv("demo", records, filters, [view["snapshot"]])
        self.assertEqual(name, "demo-checklists-2026.csv")
        rows = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
        self.assertEqual([row["年月"] for row in rows], ["2026-12", "2026-01"])

    def test_month_and_unlimited_keep_original_response_and_snapshot(self):
        report = sample("2026-12")
        original = {key: report[key] for key in
                    ("id", "month", "project", "submittedAt", "version", "templateVersion", "items")}
        for filters, suffix in (({"month": "2026-12"}, "-2026-12"), ({}, "")):
            view = checklists.history_view("demo", [report], filters)
            self.assertEqual(set(view), {"stationId", "options", "reports", "summary", "snapshot"})
            expected = report_snapshot(dict(stationId="demo", filters=filters, records=[original]))
            self.assertEqual(view["snapshot"], expected)
            name, _, _ = checklists.export_csv("demo", [report], filters, [expected])
            self.assertEqual(name, f"demo-checklists{suffix}.csv")
