"""仅核对虚构原版及已有记录的内存展示，不连接数据库或办理业务。"""
import json
import unittest

from modules import production
from modules.production import templates
from modules.production.test_plan_availability import PLAN, WORK, current_row


class PlanStopTest(unittest.TestCase):
    def test_complete_revision_preserves_original_contents(self):
        plan = dict(PLAN, version=4, workTasks=[WORK], retiredWorkTaskIds=["work-earlier"])
        row = current_row(plan)
        source = templates.stop_source(templates._current_plan(row, True), templates._read_snapshot(row["snapshot"]))
        retained = templates._stopped_revision(source)
        self.assertEqual(source, plan)
        self.assertEqual(retained, dict(plan, version=5, enabled=False))
        self.assertEqual(templates._current_plan(current_row(retained), True), retained)
        self.assertEqual(templates._catalog_view("demo", [retained])["availablePlanIds"], [])

    def test_plan_impact_separates_pending_and_issued_numbers(self):
        plan = dict(PLAN, version=2, workTasks=[WORK])
        dates = dict(startDate="2026-04-01", endDate="2026-04-30")
        fields = dict(dates, planId=plan["id"], planVersion=1, planName=plan["name"],
                      title=plan["title"], category=plan["category"], cycle=plan["cycle"], items=plan["items"])
        first = dict(action="assign", role="operator", at="2026-04-01T08:00:00+08:00", note=plan["name"],
                     project="虚构项目部", planVersion=1, description="")
        active = dict(fields, stationId="demo", id="prod-open", status="assigned", version=1,
                      history=[first], result="", itemResults={}, project=first["project"], description="")
        answers = {"record": "虚构整理完成"}
        submit = dict(action="submit", role="operator", at="2026-04-02T08:00:00+08:00",
                      note=answers["record"], itemResults=answers)
        archive = dict(action="archive", role="reviewer", at="2026-04-03T08:00:00+08:00", note="")
        archived = dict(active, id="prod-done", status="archived", version=3, history=[first, submit, archive],
                        result=submit["note"], itemResults=answers)
        last = dict(action="withdraw", role="operator", at="2026-04-02T09:00:00+08:00",
                    note="虚构重复安排", before=dates)
        retained = dict(active, id="prod-retained", version=2, history=[first, last], withdrawn=True, readOnly=True)
        event = dict(fields, action="submit", version=1, status="pending", note="虚构预审",
                     at=first["at"], role="operator", taskId=None)
        request = dict(stationId="demo", id="approval-demo", version=1, status="pending", history=json.dumps([event]))
        pending = production._pending_references([request], plan["id"])
        view = production._stop_view(plan, [active, archived, retained], pending)
        self.assertEqual(view["pending"], [dict(id="approval-demo", version=1, planVersion=1)])
        self.assertEqual((view["pendingCount"], view["inProgressCount"]), (1, 1))
        self.assertEqual(view["counts"], dict(issued=3, effective=2, withdrawn=1, executed=1))
        self.assertEqual((view["workTaskCount"], view["itemCount"]), (2, 2))
        self.assertRegex(view["impactSnapshot"], r"^[a-f0-9]{64}$")
