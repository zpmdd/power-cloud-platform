"""虚构原件与已有各版记录的内存读法。"""
import json
import unittest

import domain
import inspection
from modules.exchange import snapshots


class WithdrawnTaskRefsTest(unittest.TestCase):
    def test_original_id_and_referenced_versions(self):
        standard = dict(stationId="demo", id="item", name="虚构标准", version=2,
                        items=[dict(name="虚构检查项", inputType="text")])
        plan = dict(stationId="demo", id="plan", name="虚构巡检", version=3, enabled=True,
                    workPlan="虚构计划", cycle="每月", bindings=[dict(id="item", version=2)], standards=[standard])
        first = dict(action="assign", role="operator", at="2026-10-01T08:00:00+08:00", note=plan["name"])
        original = dict(stationId="demo", id="demo-order", title=plan["name"], planId=plan["id"],
                        planVersion=3, workPlan=plan["workPlan"], cycle=plan["cycle"], plannedDate="2026-10-31",
                        inspectionItems=inspection._plan_items(plan), answers=[], result="", status="assigned",
                        version=1, history=[first])
        original["inspectionSnapshot"] = domain._inspection_snapshot(original)
        initial = dict(plannedDate="2026-10-31", plannedEndDate="2026-10-31")
        second = dict(plannedDate="2026-11-03", plannedEndDate="2026-11-04")
        third = dict(plannedDate="2026-11-07", plannedEndDate="2026-11-07")
        history = [
            first,
            dict(action="reschedule", role="operator", at="2026-10-02T08:00:00+08:00",
                 note="虚构排期一", before=initial, after=second),
            dict(action="reschedule", role="operator", at="2026-10-03T08:00:00+08:00",
                 note="虚构排期二", before=second, after=third),
            dict(action="withdraw", role="operator", at="2026-10-04T08:00:00+08:00",
                 note="虚构重复排期", before=third),
        ]
        raw = json.dumps(dict(original, version=4, plannedDate=third["plannedDate"], history=history))
        key = original["id"]
        stored = snapshots._task(raw, "demo", key)
        self.assertTrue(domain.valid_task_history(stored))
        issued = inspection._first_assignment(stored, plan, [original])
        self.assertEqual(issued, original)
        retained = inspection._withdrawal_view(stored, "operator", issued)["task"]
        refs = snapshots._historical_refs([retained], {key}, {key: {3, 1}})
        self.assertEqual(refs, dict(energy=[key], inspection=[
            dict(recordId=key, recordVersion=1, value="assigned"),
            dict(recordId=key, recordVersion=3, value="assigned"),
        ]))
        self.assertEqual(json.dumps(stored), raw)
