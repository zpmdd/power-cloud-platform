import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  hasTaskHistory,
  type ProductionTask,
  productionStatus,
  taskTab,
} from "../src/app/dashboard/production/production";
import { readRecordTarget } from "../src/app/dashboard/production/record-link";
import { RecordBody } from "../src/app/dashboard/records/record-detail";
import { annualRows, recordPath, summarize } from "../src/app/dashboard/records/records";
import assert from "node:assert/strict";
import test from "node:test";

const initial = { startDate: "2026-12-30", endDate: "2026-12-31" };
const second = { startDate: "2027-01-03", endDate: "2027-01-05" };
const latest = { startDate: "2027-02-10", endDate: "2027-02-12" };
const snapshot = { project: "虚构项目部", description: "虚构资料整理", planVersion: 2 };
const original: ProductionTask = {
  ...initial,
  ...snapshot,
  stationId: "demo",
  id: `prod-${"a".repeat(32)}`,
  planId: "demo-plan",
  planName: "虚构年度方案",
  title: "虚构资料复核",
  category: "资料",
  cycle: "月度",
  items: [{ type: "text", id: "record", label: "虚构整理情况" }],
  status: "assigned",
  version: 1,
  history: [{ ...snapshot, action: "assign", role: "operator", at: "2026-12-11T08:00:00+08:00", note: "虚构年度方案" }],
  result: "",
  itemResults: {},
};

test("虚构普通工单仍按原计划开始日归年并保留原状态", () => {
  const rows = annualRows([original], original.stationId, "production", "2026");
  assert.ok(rows);
  assert.equal(taskTab(original), "execute");
  assert.deepEqual(
    summarize(rows, 12, "assigned", original.title).selected.map((item) => item.id),
    [original.id],
  );
});

test("虚构撤派原号按末次计划归年，保留首派、两次调期和末版原因", () => {
  const task: ProductionTask = {
    ...original,
    ...latest,
    readOnly: true,
    withdrawn: true,
    originalSchedule: initial,
    version: 4,
    history: [
      ...original.history,
      {
        action: "reschedule",
        role: "operator",
        at: "2026-12-12T08:00:00+08:00",
        note: "虚构首次调整",
        before: initial,
        after: second,
      },
      {
        action: "reschedule",
        role: "operator",
        at: "2026-12-13T08:00:00+08:00",
        note: "虚构再次调整",
        before: second,
        after: latest,
      },
      { action: "withdraw", role: "operator", at: "2026-12-14T10:30:00+08:00", note: "虚构重复安排", before: latest },
    ],
  };
  assert.ok(hasTaskHistory(task));
  assert.equal(productionStatus(task), "withdrawn");
  assert.equal(taskTab(task), "history");
  const rows = annualRows([task], task.stationId, "production", "2027", true);
  assert.ok(rows);
  const result = summarize(rows, 2, "all", `#${task.id}`);
  assert.equal(result.selected[0].withdrawalReason, "虚构重复安排");
  assert.equal(result.byStatus.withdrawn, 1);
  const link = new URLSearchParams({ station: task.stationId, taskId: result.selected[0].id });
  const target = readRecordTarget(link, task.stationId);
  assert.ok(target?.id);
  assert.equal(recordPath(task.stationId, "production", target.id), `/stations/demo/production/tasks/${task.id}`);
  const html = renderToStaticMarkup(createElement(RecordBody, { record: task }));
  assert.match(html, /已撤派 · 只读.*V4.*首次计划 2026-12-30.*2027-01-03.*虚构首次调整.*2027-02-10.*虚构再次调整/);
  assert.match(html, /原号已撤派.*V4.*运行员.*2026-12-14 10:30:00.*撤派前计划 2027-02-10.*撤派原因 · 虚构重复安排/);
});
