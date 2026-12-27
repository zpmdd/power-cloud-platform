"""在内存中传递虚构方案的版本内容，不连接数据库。"""
import json
import unittest
from unittest.mock import Mock, patch

from modules import standards


class PlanCountTest(unittest.TestCase):
    def test_cycle_count_is_versioned_independently_of_submitted_tasks(self):
        store = Mock()
        store.execute.return_value.rowcount = 1
        plan = dict(id="demo-plan", name="虚构资料核对")
        config = dict(workPlan="虚构周计划", cycle="每周", enabled=False,
                      bindings=[dict(id="demo-standard", version=1)])
        old = dict(plan, **config, stationId="demo", version=1)
        body = dict(config, version=1, reason="填写计划执行数", plannedExecutionCount=3)

        # 保留实际保存与读取逻辑，只用内存提供目录、绑定标准和保存后的版本行。
        with patch.object(standards, "_bound", return_value=[dict(id="demo-standard", version=1)]):
            saved = standards._save_plan(store, "demo", old, body, "operator")
            data = store.execute.call_args.args[1][-1]
            self.assertEqual((saved["version"], saved["plannedExecutionCount"]), (2, 3))
            store.execute.side_effect = [[(data,)], [(data,), (json.dumps(old),)], [(data,)], []]
            selected = standards._detail(store, "demo", plan, 2)
            history = standards._versions(store, "demo", "plan", plan["id"], history=True)
            with patch.object(standards, "plans", return_value=[plan]):
                row, = standards._plan_list(store, "demo", {})["items"]

            store.execute.side_effect = None
            enabled = standards._save_plan(store, "demo", saved, dict(
                config, version=2, enabled=True, reason="虚构启用"), "operator")
            self.assertEqual(enabled["plannedExecutionCount"], 3)
            cleared = standards._save_plan(store, "demo", enabled, dict(
                config, version=3, enabled=True, plannedExecutionCount=None, reason="清空计划数"), "operator")
            self.assertNotIn("plannedExecutionCount", cleared)

        for version in (selected, history[0], row):
            self.assertEqual((version["cycle"], version["plannedExecutionCount"]), ("每周", 3))
            self.assertEqual(version["bindings"], config["bindings"])
        self.assertNotIn("plannedExecutionCount", history[1])
        self.assertEqual((row["executedCount"], row["taskCount"]), (0, 0))
