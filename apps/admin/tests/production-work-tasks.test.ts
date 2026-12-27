import type { Plan, WorkTask } from "../src/app/dashboard/production/production";
import { taskRows } from "../src/app/dashboard/production/work-tasks";
import assert from "node:assert/strict";
import test from "node:test";

test("同方案按任务类别合并行，重名任务可独立选取，按标题筛选后重算类别行数", () => {
  const work: WorkTask = {
    id: "fictional-main",
    title: "虚构检查",
    category: "虚构维护",
    cycle: "每月",
    months: [1],
    items: [{ id: "main", type: "text", label: "虚构记录" }],
  };
  const another = { ...work, id: "fictional-other", category: "虚构复核", title: "虚构复核" };
  const same = { ...work, id: "fictional-same", months: [2], items: [{ ...work.items[0], id: "other" }] };
  const plan: Plan = {
    ...work,
    name: "虚构方案甲",
    stationId: "虚构站",
    workTasks: [another, same],
  };
  const plans = [plan, { ...plan, id: "fictional-legacy", name: "虚构方案乙", workTasks: undefined }];
  const rows = taskRows(plans, "", "");
  assert.deepEqual(
    rows.map((row) => row.span),
    [2, undefined, 1, 1],
  );
  assert.equal(new Set(rows.map((row) => row.key)).size, 4);
  assert.equal(rows[1].task?.items[0].id, "other");
  assert.equal(rows[1].task?.months[0], 2);
  assert.deepEqual(
    taskRows(plans, plan.id, "复核").map((row) => [row.task?.id, row.span]),
    [[another.id, 1]],
  );
  assert.equal(taskRows(plans, plan.id, "检查").length, 2);
});
