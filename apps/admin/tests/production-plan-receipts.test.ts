import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ReceiptLine, receiptProgress } from "../src/app/dashboard/production/dispatch-receipt";
import { WorkList } from "../src/app/dashboard/production/plan-work-items";
import { planWorkRows } from "../src/app/dashboard/production/plan-work-items-data";
import type { Plan, ProductionTask } from "../src/app/dashboard/production/production";
import assert from "node:assert/strict";
import test from "node:test";

const initial = { startDate: "2027-01-01", endDate: "2027-01-03" };
const next = { startDate: "2027-02-04", endDate: "2027-02-06" };
const snapshot = { project: "虚构项目部", description: "虚构资料整理", planVersion: 2 };
const first = {
  ...snapshot,
  action: "assign",
  role: "operator",
  at: "2026-12-01T10:00:00+08:00",
  note: "虚构方案",
} as const;
const original: ProductionTask = {
  ...initial,
  ...snapshot,
  stationId: "demo",
  planId: "demo-plan",
  planName: first.note,
  id: `prod-${"a".repeat(32)}`,
  category: "虚构类别",
  title: "虚构资料核对",
  cycle: "每月",
  items: [{ type: "text", id: "summary", label: "虚构摘要" }],
  version: 1,
  status: "assigned",
  history: [first],
  result: "",
  itemResults: {},
};
const changed: ProductionTask = {
  ...original,
  ...next,
  version: 2,
  history: [
    first,
    {
      action: "reschedule",
      role: "operator",
      at: "2026-12-02T10:00:00+08:00",
      note: "虚构调整",
      before: initial,
      after: next,
    },
  ],
};
const retained: ProductionTask = {
  ...changed,
  version: 3,
  withdrawn: true,
  readOnly: true,
  originalSchedule: initial,
  history: [
    ...changed.history,
    { action: "withdraw", role: "operator", at: "2026-12-03T10:00:00+08:00", note: "虚构留存", before: next },
  ],
};

test("虚构方案按各版原号与工作任务来源分列，归档含在有效内，多轮提交只计一次", () => {
  const workTaskId = "demo-work";
  const work = {
    title: original.title,
    category: original.category,
    cycle: original.cycle,
    months: [1],
    items: original.items,
  };
  const plan: Plan = {
    ...work,
    stationId: original.stationId,
    id: original.planId,
    name: original.planName,
    version: 3,
    workTasks: [{ ...work, id: workTaskId }],
  };
  const assigned = { ...first, workTaskId, planVersion: plan.version, workYear: "2027", dispatchRemark: "" };
  const submission = {
    action: "submit",
    role: "operator",
    at: "2027-01-01T09:00:00+08:00",
    note: "虚构说明",
    itemResults: { summary: "虚构摘要" },
  } as const;
  const archived: ProductionTask = {
    ...original,
    id: `prod-${"b".repeat(32)}`,
    workTaskId,
    planVersion: plan.version,
    workYear: "2027",
    dispatchRemark: "",
    status: "archived",
    version: 5,
    result: submission.note,
    itemResults: submission.itemResults,
    history: [
      assigned,
      submission,
      { action: "return", role: "reviewer", at: "2027-01-01T10:00:00+08:00", note: "虚构补充" },
      { ...submission, at: "2027-01-01T11:00:00+08:00" },
      { action: "archive", role: "reviewer", at: "2027-01-01T12:00:00+08:00", note: "" },
    ],
  };
  const tasks = [archived, retained];
  const counts = { issued: 2, effective: 1, withdrawn: 1, executed: 1 };
  const main = planWorkRows(plan, tasks, counts, null);
  assert.deepEqual(main.counts, counts);
  assert.deepEqual(main.taskCounts, { issued: 1, effective: 0, withdrawn: 1, executed: 0 });
  assert.deepEqual(
    main.rows.map((row) => row.key),
    [`template:${plan.id}`, `order:${retained.id}`],
  );
  const html = renderToStaticMarkup(
    createElement(WorkList, { plan, tasks, counts, taskId: workTaskId, reload: () => undefined }),
  );
  assert.match(html, /全方案 · 各派发版本 · 累计派发 2 · 仍有效 1 · 已核撤派 1 · 实际执行 1/);
  assert.match(html, /所选任务 demo-work · 累计派发 1 · 仍有效 1 · 已核撤派 0 · 实际执行 1/);
  assert.ok(html.includes(archived.id));
  assert.match(html, /已归档 · 有过提交/);
});

test("虚构原号的首版回执与调期后计划、撤派留存并列", () => {
  function read(current: ProductionTask) {
    const progress = receiptProgress(original, current);
    assert.equal(progress.task, current);
    return renderToStaticMarkup(createElement(ReceiptLine, { original, progress }));
  }
  const frozen = "首次回执 V1 · 原计划 2027-01-01 至 2027-01-03";
  const updated = read(changed);
  assert.ok(updated.includes(frozen));
  assert.match(updated, /当前 V2 · 待填报 · 当前计划 2027-02-04 至 2027-02-06/);
  const kept = read(retained);
  assert.ok(kept.includes(frozen));
  assert.ok(kept.includes(original.id));
  assert.match(kept, /当前 V3 · 已撤派 · 只读 · 撤派前计划 2027-02-04 至 2027-02-06/);
});
