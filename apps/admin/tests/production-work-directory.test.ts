import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { matchesRemoval, RemovalTrigger, removable } from "../src/app/dashboard/plans/plan-removal";
import { removedMatches } from "../src/app/dashboard/plans/removed-plans";
import {
  directoryCsv,
  directoryRows,
  inspectionPlans,
  inspectionSnapshot,
  selectedInspectionRemoval,
} from "../src/app/dashboard/production/plan-directory";
import type { Plan } from "../src/app/dashboard/production/production";
import type { Configuration } from "../src/app/dashboard/standards/shared";
import assert from "node:assert/strict";
import test from "node:test";

const common = { stationId: "虚构站", id: "虚构甲", name: "虚构年度计划" };
const production: Plan = {
  ...common,
  title: "虚构工作任务",
  description: "虚构说明",
  category: "虚构维护",
  cycle: "逐月",
  version: 3,
  months: [4, 5],
  items: [{ id: "虚构项", type: "text", label: "虚构记录" }],
};
const inspection: Configuration = {
  ...common,
  workPlan: "虚构关联计划",
  description: "虚构月检说明",
  cycle: "每月",
  enabled: true,
  version: 2,
  bindings: [{ id: "虚构标准", version: 1 }],
};

test("目录仅按计划名称联查类型，同名同号方案按来源独立定位", () => {
  const others = { ...production, id: "虚构乙", name: "虚构月度计划", title: common.name, description: common.name };
  const plans = [production, others];
  const checks = [inspection, { ...inspection, id: "虚构丙", name: "虚构周计划", workPlan: common.name }];
  const query = "年度";
  const rows = directoryRows(plans, checks, { query });
  assert.equal(rows.length, 2);
  assert.equal(new Set(rows.map((row) => row.key)).size, 2);
  assert.deepEqual(
    directoryRows(plans, checks, { query, planType: "production" }).map((row) => row.plan),
    [production],
  );
  assert.deepEqual(
    directoryRows(plans, checks, { query, planType: "inspection" }).map((row) => row.plan),
    [inspection],
  );
});

test("虚构混合目录按本页单选和本行分别定位巡检方案，原号留版后保留同号生产方案", () => {
  const picked = { ...inspection, id: "虚构乙" };
  const paused = { ...inspection, enabled: false };
  const filters = { query: "年度", planType: "" };
  const page = directoryRows([production], [picked, paused], filters);
  const selected = selectedInspectionRemoval([page[0].key], page);
  const row = page[1];
  assert.equal(selected, picked);
  assert.ok(row.type === "inspection" && removable(row.plan, common.stationId));
  const trigger = (plan: Configuration, row: boolean) =>
    renderToStaticMarkup(createElement(RemovalTrigger, { plan, row, onClick: () => undefined }));
  assert.match(trigger(selected, false), /移出目录 · 所选 · 虚构年度计划 · 虚构乙/);
  assert.match(trigger(row.plan, true), /移出目录 · 本行 · 虚构年度计划 · 虚构甲/);

  const retained = {
    ...paused,
    stationName: "虚构电站",
    version: 3,
    removed: true,
    confirmed: true,
    canAssign: false,
    reason: "虚构年度安排结束",
    role: "operator",
    at: "2027-01-02T08:00:00+08:00",
    taskCount: 2,
    executedCount: 1,
  } as const;
  assert.ok(matchesRemoval(row.plan, retained, retained.reason));
  const current = inspectionPlans({ stationId: common.stationId, items: [picked, retained] }, common.stationId);
  assert.ok(current);
  assert.deepEqual(
    directoryRows([production], current, filters).map((item) => item.key),
    ["inspection:虚构乙", "production:虚构甲"],
  );
  assert.deepEqual(removedMatches([retained], row.plan.id), [retained]);
});

test("巡检目录保留启停版本和标准引用，累计执行数更新后仍能核对同一版配置", () => {
  const items = [inspection, { ...inspection, id: "虚构停用", enabled: false }];
  const before = inspectionPlans({ stationId: common.stationId, items }, common.stationId);
  const after = inspectionPlans(
    { stationId: common.stationId, items: items.map((plan) => ({ ...plan, executedCount: 2 })) },
    common.stationId,
  );
  assert.ok(before && after);
  assert.deepEqual(before, items);
  assert.equal(inspectionSnapshot(before), inspectionSnapshot(after));
});

test("目录导出取全部匹配行并分列生产说明、巡检工作计划和版本", () => {
  const plans = Array.from({ length: 11 }, (_, i) => ({ ...production, id: `虚构生产${i}` }));
  const rows = directoryRows(plans, [inspection], { query: "年度" });
  const csv = directoryCsv(rows);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 13);
  assert.ok(
    lines.some(
      (line) => line.includes('"巡检任务","2","每月","虚构月检说明"') && line.includes('"虚构关联计划","启用"'),
    ),
  );
  assert.ok(lines.some((line) => line.includes('"虚构生产10"') && line.includes('"生产任务","3","逐月","虚构说明"')));
});
