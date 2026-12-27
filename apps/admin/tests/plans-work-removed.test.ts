import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { currentPlan, type RemovedPlan } from "../src/app/dashboard/plans/plan-data";
import { RemovedRow, removedMatches } from "../src/app/dashboard/plans/removed-plans";
import { directoryRows, inspectionPlans } from "../src/app/dashboard/production/plan-directory";
import { Issued, PlanDiff } from "../src/app/dashboard/standards/changes";
import type { PlanImpact, Standard } from "../src/app/dashboard/standards/shared";
import assert from "node:assert/strict";
import test from "node:test";

const original = {
  stationId: "demo",
  id: "demo-plan-a",
  name: "虚构甲方案",
  cycle: "每月",
  workPlan: "虚构月度计划",
  enabled: true,
  version: 3,
  bindings: [{ id: "demo-standard", version: 2 }],
};
const removed: RemovedPlan & { stationName: string } = {
  ...original,
  stationName: "虚构电站",
  version: 4,
  removed: true,
  reason: "虚构计划已结束",
  role: "operator",
  at: "2027-04-05T09:30:00+08:00",
  taskCount: 5,
  executedCount: 3,
};

test("现行保留启用、停用和原有零版，混合目录保留同名生产方案", () => {
  const enabled = { ...original, id: "demo-plan-b", name: "虚构乙方案" };
  const disabled = { ...original, id: "demo-plan-c", name: "虚构丙方案", enabled: false, removed: false };
  const pending = { ...disabled, id: "demo-plan-d", name: "虚构丁方案", version: 0, bindings: [] };
  const items = [enabled, disabled, removed, pending];
  assert.deepEqual(items.filter(currentPlan), [enabled, disabled, pending]);
  const plans = inspectionPlans({ stationId: original.stationId, items }, original.stationId);
  assert.deepEqual(plans, [enabled, disabled]);
  const production = {
    stationId: original.stationId,
    id: original.id,
    name: original.name,
    title: "虚构生产任务",
    category: "虚构类别",
    months: [4],
    cycle: "每月",
    items: [],
  };
  const rows = directoryRows([production], plans, { query: original.name });
  assert.deepEqual(
    rows.map((row) => row.type),
    ["production"],
  );
});

test("留存按原号或名称查到同一行，展示移出版、原状态、时间、原因与累计", () => {
  const rows = [removed, { ...removed, id: "demo-plan-e", name: "虚构戊方案", enabled: false }];
  assert.deepEqual(removedMatches(rows, "demo-plan-a"), [removed]);
  assert.deepEqual(removedMatches(rows, "甲方案"), [removed]);
  const html = renderToStaticMarkup(createElement(RemovedRow, { plan: removed, view: () => undefined }));
  assert.match(html, /V4 · 原启用.*2027-04-05 09:30:00.*虚构计划已结束.*5 \/ 3/);
  assert.deepEqual(html.match(/aria-label="[^"]+"/g), ['aria-label="历史与影响 · 虚构甲方案 · demo-plan-a"']);
});

test("留存版与原版沿用绑定和全期已派数，各版已派数分别展示", () => {
  const standard: Standard = {
    ...original.bindings[0],
    stationId: original.stationId,
    name: "虚构标准",
    inspectionType: "区域",
    deviceType: "虚构类型",
    sortOrder: 1,
    at: "2027-03-01T09:30:00+08:00",
    role: "seed",
    reason: "虚构示例",
    items: [],
  };
  const previous = { ...original, standards: [standard] };
  const plan = { ...removed, standards: [standard] };
  const impact: PlanImpact = {
    plan,
    previous,
    updates: [],
    taskCount: 5,
    versionTaskCount: 0,
    unversionedTaskCount: 1,
    referenceCounts: [{ ...original.bindings[0], taskCount: 4 }],
  };
  const diff = renderToStaticMarkup(createElement(PlanDiff, { before: previous, after: plan, names: new Map() }));
  assert.match(diff, /方案目录.*现行.*已移出/);
  const issued = (value: PlanImpact) =>
    renderToStaticMarkup(createElement(Issued, { impact: value })).replace(/<[^>]+>/g, "");
  assert.match(issued(impact), /累计已派 5 单 · V4 已派 0 单 · 未记录方案版本 1 单/);
  assert.match(
    issued({ ...impact, plan: previous, previous: null, versionTaskCount: 4 }),
    /累计已派 5 单 · V3 已派 4 单/,
  );
});
