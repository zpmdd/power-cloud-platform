"""只核对虚构方案的内存版本和下达快照。"""
import unittest

from modules import production
from modules.production import templates


PLAN = dict(id="fictional-plan", stationId="fictional-station", version=1, name="虚构方案",
            description="虚构说明", title="虚构主任务", category="检查", cycle="逐月", months=[1],
            items=[dict(id="main", label="虚构主项", type="text")])
WORK = dict(title="虚构记录", category="维护", cycle="逐月", months=[3, 2],
            items=[dict(id="reading", label="虚构读数", type="integer", min=0, max=20)])


class WorkTaskTest(unittest.TestCase):
    def test_append_and_revise_one_task_within_plan_versions(self):
        first = templates.revise_work_task(PLAN, WORK)
        second = templates.revise_work_task(first, dict(WORK, category="检查", months=[4]))
        task = first["workTasks"][0]
        change = dict(task, title="虚构复核", category="复核", cycle="每季", months=[6],
                      items=[dict(id="note", label="虚构复核记录", type="text")])
        updated = templates.revise_work_task(second, change)

        self.assertEqual([first["version"], second["version"], updated["version"]], [2, 3, 4])
        self.assertEqual({key: updated[key] for key in PLAN if key != "version"},
                         {key: value for key, value in PLAN.items() if key != "version"})
        self.assertNotIn("workTasks", PLAN)
        self.assertEqual(first["workTasks"], [dict(WORK, id=task["id"], months=[2, 3])])
        self.assertNotEqual(task["id"], second["workTasks"][1]["id"])
        self.assertEqual(second["workTasks"][0], task)
        self.assertEqual(updated["workTasks"], [change, second["workTasks"][1]])

    def test_single_dispatch_keeps_selected_task_and_original_requirements(self):
        plan = templates.revise_work_task(PLAN, WORK)
        selected = plan["workTasks"][0]
        dates = dict(planVersion=2, startDate="2030-02-01", endDate="2030-02-02")
        snapshot = production._snapshot(plan, dates, "虚构项目部", work_id=selected["id"])
        extra = dict(id="extra", label="虚构补充记录", type="text")
        issued = templates.dispatch_work(snapshot, dict(
            year="2030", title=selected["title"], category=selected["category"], cycle=selected["cycle"],
            remark="虚构说明", extraItems=[extra]))
        later = templates.revise_work_task(plan, dict(selected, title="虚构新版", items=PLAN["items"]))
        main = production._snapshot(later, dict(planVersion=3, startDate="2030-01-01", endDate="2030-01-02"),
                                    "虚构项目部")

        self.assertEqual((issued["planId"], issued["planVersion"], issued["workTaskId"]),
                         (PLAN["id"], 2, selected["id"]))
        self.assertEqual(issued["title"], WORK["title"])
        self.assertEqual(issued["items"], WORK["items"] + [extra])
        self.assertNotIn("workTaskId", main)
        self.assertEqual(main["items"], PLAN["items"])
