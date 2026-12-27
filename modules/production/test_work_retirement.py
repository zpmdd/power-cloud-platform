"""虚构方案的内存快照与原值核对，不调用业务入口或存储。"""
import json
import unittest

from modules import production
from modules.production import templates
from modules.production.test_plan_availability import PLAN, WORK, current_row


class WorkRetirementTest(unittest.TestCase):
    def test_original_and_following_revisions_keep_exact_work_ids(self):
        left = dict(WORK, id="work-left", months=[6])
        right = dict(WORK, id="work-right", months=[7])
        original = dict(PLAN, version=6, workTasks=[left, WORK, right], retiredWorkTaskIds=["work-earlier"])
        frozen = json.dumps(original)
        event = dict(action="submit", role="operator", version=1, status="pending", note="虚构计划",
                     planId=PLAN["id"], planVersion=6, planName=PLAN["name"], title=PLAN["title"],
                     category=PLAN["category"], cycle=PLAN["cycle"], items=PLAN["items"],
                     startDate="2026-04-29", endDate="2026-05-02", at="2026-04-20T08:00:00+08:00")
        row = dict(id="approval-demo", version=1, history=json.dumps([event]))
        pending = production._pending_references([row], PLAN["id"], include_dates=True)
        view = production._stop_view(original, [], pending, work_id=WORK["id"])
        self.assertEqual(view["pending"], [dict(id=row["id"], version=1, planVersion=6,
                                                startDate="2026-04-29", endDate="2026-05-02")])
        self.assertEqual(view["workTaskId"], WORK["id"])
        self.assertRegex(view["impactSnapshot"], r"^[a-f0-9]{64}$")

        following = templates._retired_work_revision(original, view["workTaskId"])
        retired = ["work-earlier", WORK["id"]]
        self.assertEqual(following, dict(PLAN, version=7, workTasks=[left, right], retiredWorkTaskIds=retired))
        self.assertEqual(original, json.loads(frozen))
        old = templates.select_work_task(templates._read_snapshot(frozen), WORK["id"])
        self.assertEqual((old["version"], old["months"], old["items"]), (6, [5], WORK["items"]))

        # 同名任务只构造下一版字典，检查新号与存量号、已退出号均分开。
        same_title = {key: value for key, value in WORK.items() if key != "id"}
        later = templates.revise_work_task(following, same_title)
        added = later["workTasks"][-1]
        self.assertNotIn(added["id"], [left["id"], right["id"], *retired])
        self.assertEqual(added, dict(same_title, id=added["id"]))
        revised = templates.revise_work_task(later, dict(added, months=[8]))
        self.assertEqual(revised["workTasks"][-1], dict(added, months=[8]))
        for saved in (following, later, revised):
            current = templates._current_plan(current_row(saved), True)
            self.assertEqual(templates.stop_source(current, saved), saved)
            self.assertEqual(current["retiredWorkTaskIds"], retired)
            self.assertEqual(current["workTasks"][:2], [left, right])
            self.assertTrue(set(retired).isdisjoint(task["id"] for task in current["workTasks"]))
            self.assertEqual(templates._catalog_view("demo", [current])["availablePlanIds"], [PLAN["id"]])
