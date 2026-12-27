"""用已存在的虚构内存记录核对检查计划清单、原号历史与实际检查计数。"""
import json
import unittest

from changes import _changes
from . import inspection_plans
from .project_report import project_rows
from .reports import _report_items, period


ORIGINAL = dict(project="虚构项目", unit="虚构检查组", plannedDate="2030-03-02", content="虚构例行检查")
REVISED = dict(ORIGINAL, plannedDate="2030-03-05", inspector="虚构检查员")
PLAN = dict(action="plan", role="operator", at="2030-03-01T09:00:00+08:00", note=ORIGINAL["content"])
REVISION = dict(action="revise", version=2, role="operator", at="2030-03-01T10:00:00+08:00",
                note="虚构改期", before=dict(ORIGINAL, inspector=""), after=REVISED)
CANCEL = dict(action="cancel", version=3, previousVersion=2, role="operator", at="2030-03-01T11:00:00+08:00",
              note="虚构重复排期", before=REVISED, confirmed=True, linkedHazardCount=0)
PENDING = dict(ORIGINAL, id="demo-a", stationId="demo", status="planned", checkedDate=None,
               result="", archivedAt=None, version=1, history=[PLAN])
ADJUSTED = dict(PENDING, **REVISED, id="demo-b", version=2, history=[PLAN, REVISION])
RETAINED = dict(ADJUSTED, id="demo-c", version=3, history=[PLAN, REVISION, CANCEL])


def stored(*entries):
    return [(entry["id"], entry.get("inspectionId"), json.dumps(entry)) for entry in entries]


class InspectionPlanTest(unittest.TestCase):
    def test_lists_and_original_history(self):
        rows = stored(RETAINED, ADJUSTED, PENDING)
        self.assertEqual(list(inspection_plans.items(rows, "demo", "operator", scope="active")),
                         [ADJUSTED, PENDING])
        active = list(inspection_plans.items(rows, "demo", "operator", scope="active", include=True, counts={}))
        self.assertEqual([(item["version"], item["cancellationCandidate"]) for item in active], [(2, True), (1, True)])
        self.assertTrue(active[0]["supportsCancellation"])
        retained, = inspection_plans.items(rows, "demo", "operator", scope="cancelled")
        original, = inspection_plans.items(stored(RETAINED), "demo", "operator")
        self.assertEqual(original, retained)
        self.assertEqual(retained, dict(RETAINED, cancelled=True, readOnly=True))

    def test_original_version_and_receipt(self):
        original = dict(ADJUSTED, id=RETAINED["id"])
        row, = stored(original)
        source, basis = inspection_plans.verify_plan("demo", original["id"], 2, row, {})
        self.assertEqual(basis, dict(before=REVISED, previousVersion=2, linkedHazardCount=0))
        receipt, = inspection_plans.items(stored(RETAINED), "demo", "operator")
        event = receipt["history"][-1]
        self.assertEqual(receipt["history"][:-1], source["history"])
        self.assertEqual({key: event[key] for key in basis}, basis)
        self.assertEqual((event["version"], receipt["version"]), (3, 3))
        actions = _changes("demo", "safety", ["inspections", source["id"], "actions"], receipt)
        self.assertEqual(list(actions), [("safety", "撤销误排检查计划", original["id"], 3)])

    def test_actual_inspection_and_linked_hazard_totals(self):
        executed = dict(PENDING, id="demo-d", status="executed", version=2, checkedDate="2030-03-04",
                        result="虚构结果", problemCount=2, rectifiedCount=0,
                        history=[PLAN, dict(action="execute", role="operator", at="2030-03-04T10:00:00+08:00",
                                            note="虚构结果", problemCount=2, rectifiedCount=0)])
        hazard = dict(id="demo-h", stationId="demo", inspectionId=executed["id"], status="registered",
                      project=ORIGINAL["project"], foundDate=executed["checkedDate"], description="虚构隐患",
                      version=1, history=[dict(action="register", role="operator", note="虚构隐患",
                                               at="2030-03-04T11:00:00+08:00")])
        counts = inspection_plans.link_counts("demo", stored(hazard))
        row, = inspection_plans.items(stored(executed), "demo", "operator", include=True, counts=counts)
        self.assertEqual((row["linkedHazardCount"], row["cancellationCandidate"]), (1, False))
        records = [("inspections", json.dumps(item)) for item in (RETAINED, ADJUSTED, executed)]
        records.append(("hazards", json.dumps(hazard)))
        dates = period({"month": "2030-03"})
        facts = list(_report_items(records, "demo", dates, None, with_links=True))
        self.assertEqual([(item["id"], item["date"]) for metric, item in facts if metric == "inspectionCount"],
                         [("demo-d", "2030-03-04")])
        project, = project_rows("demo", dates, facts, [])
        self.assertEqual((project["inspectionCount"], project["hazardCount"], project["linkedCount"]), (1, 1, 1))
        self.assertEqual((project["problemCount"], project["rectifiedCount"]), (2, 0))
