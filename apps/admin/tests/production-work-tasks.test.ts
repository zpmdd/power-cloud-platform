import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { directoryRows } from "../src/app/dashboard/production/plan-directory";
import { PlanRecordNumber } from "../src/app/dashboard/production/plan-editor";
import { PlanScope, RevisionTask } from "../src/app/dashboard/production/plan-panel";
import {
  matchesPlanChange,
  retireTarget,
  type StopImpact,
  stopScope,
  stopTarget,
} from "../src/app/dashboard/production/plan-stop";
import { RetireTrigger, StopSummary, StopTrigger } from "../src/app/dashboard/production/plan-stop-dialog";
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

test("虚构方案与追加任务长号保留连续原文，主任务周期与月份成组", () => {
  const suffix = "0123456789abcdef".repeat(2);
  const id = `prod-plan-${suffix}`;
  const plan = renderToStaticMarkup(createElement(PlanRecordNumber, { id }));
  assert.ok(plan.includes(`text-balance break-all select-all">${id}</span>`));

  const item = { ...original, id: `work-${suffix}`, months: [11] };
  const extra = renderToStaticMarkup(createElement(RevisionTask, { item, main: false }));
  assert.match(extra, /whitespace-nowrap">任务编号<\/span>/);
  assert.ok(extra.includes(`text-balance break-all select-all">${item.id}</span>`));
  const main = renderToStaticMarkup(createElement(RevisionTask, { item: { ...original, months: [11] }, main: true }));
  assert.match(main, /主任务/);
  assert.match(main, /每月 · <span class="inline-block max-w-full text-balance">11 月<\/span>/);
  assert.ok(main.includes(original.items[0].label));
});

test("虚构追加任务按所选和本行原号退出，整案影响与跨月待审分列，旧版执行项可查", () => {
  const first: WorkTask = {
    id: "demo-a",
    title: "虚构同名任务",
    category: "虚构维护",
    cycle: "每月",
    months: [2, 3],
    items: [{ id: "demo-note", type: "text", label: "虚构原记录" }],
  };
  const second = { ...first, id: "demo-b", items: [{ ...first.items[0], label: "虚构补充记录" }] };
  const plan = { ...original, version: 4, workTasks: [first, second], retiredWorkTaskIds: ["demo-earlier"] };
  const other = { ...plan, id: "demo-other", name: "虚构其他方案", workTasks: [first] };
  const catalog = [other, plan];
  const visible = taskRows(catalog, "", "同名");
  const available = new Set(catalog);
  const selected = retireTarget([visible[1].key], visible, plan.stationId, available);
  const row = retireTarget(visible[2], visible, plan.stationId, available);
  assert.ok(selected && row);
  const button = (target: typeof row, rowButton: boolean) =>
    renderToStaticMarkup(createElement(RetireTrigger, { target, row: rowButton, open: () => undefined }));
  assert.match(button(selected, false), /所选追加任务 · demo-main · V4 · 虚构同名任务 · demo-a/);
  assert.match(button(row, true), /本行追加任务 · demo-main · V4 · 虚构同名任务 · demo-b/);
  const impact: StopImpact = {
    plan,
    workTaskId: second.id,
    workTaskCount: 3,
    itemCount: 3,
    counts: { issued: 4, effective: 3, withdrawn: 1, executed: 2 },
    inProgressCount: 1,
    pending: [{ id: "demo-pending", version: 2, planVersion: 3, startDate: "2027-02-28", endDate: "2027-03-04" }],
    pendingCount: 1,
    impactSnapshot: "b".repeat(64),
  };
  const scope = stopScope(row.plan, impact, row);
  assert.ok(scope?.snapshot);
  const html = renderToStaticMarkup(createElement(StopSummary, { impact, scope }));
  assert.match(html, /本次仅退出.*demo-b.*每月 · 执行月份 2、3 月 · 1 个执行项/);
  assert.match(html, /整份方案（退出前） · 3 项任务 · 3 个执行项.*保留主任务.*保留追加任务.*demo-a/);
  assert.match(html, /累计下达 4 张.*引用方案 V3 · 原计划 2027-02-28 至 2027-03-04/);
  const next = { ...plan, version: 5, workTasks: [first], retiredWorkTaskIds: ["demo-earlier", second.id] };
  assert.ok(matchesPlanChange(plan, row, next));
  assert.equal(selectedWork(plan, second.id).work?.items[0].label, "虚构补充记录");
  assert.equal(selectedWork(next, second.id).work, undefined);
  assert.equal(selectedWork(next, first.id).work, first);
});

test("虚构仅余主任务时显示独立的整案确认入口", () => {
  const plan = { ...original, workTasks: [], retiredWorkTaskIds: ["demo-before"] };
  const visible = taskRows([plan], plan.id, "");
  const target = stopTarget(visible[0], visible, plan.stationId, new Set([plan]));
  assert.equal(target, plan);
  assert.match(
    renderToStaticMarkup(
      createElement(StopTrigger, { plan: target, wholePlan: true, row: true, open: () => undefined }),
    ),
    /停止整份方案新派/,
  );
});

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
