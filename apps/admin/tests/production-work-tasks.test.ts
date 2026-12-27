import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { directoryRows } from "../src/app/dashboard/production/plan-directory";
import { PlanScope } from "../src/app/dashboard/production/plan-panel";
import { type ApprovalRequest, availableActions } from "../src/app/dashboard/production/preapproval";
import { availablePlans, type Plan, type WorkTask } from "../src/app/dashboard/production/production";
import { selectedWork, taskRows } from "../src/app/dashboard/production/work-tasks";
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

const original: Plan = {
  stationId: "demo-site",
  id: "demo-main",
  name: "虚构月度维护",
  version: 1,
  title: "虚构检查",
  category: "虚构维护",
  cycle: "每月",
  months: [2],
  items: [{ id: "demo-item", type: "text", label: "虚构说明" }],
};

test("虚构生产整目录保留停止版和原待审号，新派候选取本站可用号并兼容旧版", () => {
  const stopped = { ...original, enabled: false, version: 2 };
  const current = { ...original, id: "demo-active", enabled: true };
  const catalog = { stationId: original.stationId, plans: [stopped, current], availablePlanIds: [current.id] };
  assert.deepEqual(
    directoryRows(catalog.plans, [], { query: "虚构" }).map((row) => row.plan),
    [stopped, current],
  );
  assert.deepEqual(availablePlans(catalog), [current]);
  assert.deepEqual(availablePlans({ stationId: original.stationId, plans: [original] }), [original]);
  const pending: ApprovalRequest = {
    ...original,
    id: "demo-pending",
    version: 3,
    planId: original.id,
    planVersion: 1,
    planName: original.name,
    startDate: "2027-02-01",
    endDate: "2027-02-03",
    note: "虚构待审",
    status: "pending",
    taskId: null,
  };
  const requests: ApprovalRequest[] = [
    pending,
    { ...pending, id: "demo-issued", status: "approved", taskId: "demo-order" },
  ];
  const html = renderToStaticMarkup(createElement(PlanScope, { plan: stopped, requests, available: false }));
  assert.match(html, /已停止新派.*全方案待预审 1 条.*demo-pending.*申请 V3.*引用方案 V1/);
  assert.deepEqual(availableActions("reviewer", original.stationId, pending, availablePlans(catalog)), {
    review: true,
    resubmit: false,
    outdated: true,
    approve: false,
  });
});

test("虚构同名追加任务在原版保留执行项，当前版只按剩余任务号编排", () => {
  const prior = {
    ...original,
    id: "demo-first",
    items: [{ id: "demo-extra", type: "text" as const, label: "虚构追加记录" }],
  };
  const kept = { ...original, id: "demo-second" };
  const before = { ...original, workTasks: [prior, kept] };
  const current = { ...before, version: 2, retiredWorkTaskIds: [prior.id] };
  assert.equal(selectedWork(before, prior.id).work?.items[0].label, "虚构追加记录");
  assert.deepEqual(
    taskRows([current], current.id, "").map((row) => [row.task?.id, row.span]),
    [
      [undefined, 2],
      [kept.id, undefined],
    ],
  );
  assert.equal(selectedWork(current, prior.id).work, undefined);
  assert.equal(selectedWork(current, kept.id).work, kept);
  assert.equal(selectedWork(current).work, current);
});
