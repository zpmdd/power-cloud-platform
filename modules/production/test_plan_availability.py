"""只读取虚构的方案版本、首派凭据与工单字典。"""
import json
import unittest

from domain import report_snapshot
from modules import production
from modules.production import templates


PLAN = dict(stationId="demo", id="plan-demo", version=1, name="虚构资料方案", title="虚构主任务",
            category="资料", cycle="月度", months=[4], description="",
            items=[dict(id="record", label="虚构说明", type="text")])
WORK = dict(id="work-demo", title="虚构追加任务", category="整理", cycle="年度", months=[5],
            items=[dict(id="entry", label="虚构条目", type="text")])


def current_row(saved):
    fields = {k: saved[k] for k in ("stationId", "id", "version", "name", "title", "category", "cycle")}
    return dict(fields, months=json.dumps(saved["months"]), items=json.dumps(saved["items"]),
                snapshot=json.dumps(saved))


class PlanAvailabilityTest(unittest.TestCase):
    def test_catalog_keeps_stopped_plan_and_legacy_default(self):
        stopped = dict(PLAN, version=3, enabled=False, workTasks=[WORK])
        legacy = dict(PLAN, id="plan-other", name="虚构月度方案")
        rows = [templates._current_plan(current_row(plan), True) for plan in (stopped, legacy)]
        view = templates._catalog_view("demo", rows)
        self.assertEqual(view["plans"], [stopped, legacy])
        self.assertEqual(view["availablePlanIds"], [legacy["id"]])
        self.assertEqual(view["plansSnapshot"], report_snapshot(dict(stationId="demo", plans=[stopped, legacy])))
        self.assertEqual(templates._current_plan(current_row(legacy), False),
                         {k: v for k, v in legacy.items() if k not in ("version", "description")})

    def test_work_selection_uses_its_own_revision(self):
        other = dict(WORK, id="work-other", months=[6])
        previous = dict(PLAN, version=3, workTasks=[WORK, other])
        latest = dict(PLAN, version=4, workTasks=[other], retiredWorkTaskIds=[WORK["id"]])
        current = templates._current_plan(current_row(latest), True)
        self.assertEqual(current, latest)
        self.assertEqual(current["items"], PLAN["items"])
        self.assertEqual(templates.select_work_task(current, other["id"])["months"], [6])
        original = templates._read_snapshot(json.dumps(previous))
        self.assertEqual(templates.select_work_task(original, WORK["id"])["months"], [5])
        self.assertEqual(original, previous)

    def test_original_order_keeps_first_receipt_and_counts(self):
        plan = templates._read_snapshot(json.dumps(PLAN))
        stopped = dict(PLAN, version=2, enabled=False)
        self.assertEqual(templates._catalog_view("demo", [stopped])["availablePlanIds"], [])
        row = dict(planId=plan["id"], planVersion=1, startDate="2026-04-01", endDate="2026-04-30")
        first = dict(action="assign", role="operator", at="2026-04-01T08:00:00+08:00",
                     note=plan["name"], project="虚构项目部", planVersion=1, description="")
        task = dict(row, stationId="demo", id="prod-demo", version=1, planName=plan["name"],
                    title=plan["title"], category=plan["category"], cycle=plan["cycle"], items=plan["items"],
                    project=first["project"], description="", result="", itemResults={},
                    status="assigned", history=[first])
        original = production._original_assignment(task, plan)
        receipts = [("demo-request", json.dumps([False, [row]]), json.dumps(task))]
        self.assertEqual(production._direct_receipts({task["id"]: original}, receipts), {task["id"]: task})
        self.assertEqual(production._plan_counts([task]), dict(issued=1, effective=1, withdrawn=0, executed=0))
