import type { Assessment } from "../src/app/dashboard/assessments/assessments";
import { assessmentCells, assessmentGroups } from "../src/app/dashboard/assessments/group-rows";
import { planCells, planHeaders, planLines } from "../src/app/dashboard/metering/plan-rows";
import assert from "node:assert/strict";
import test from "node:test";

const site = { id: "fixture", name: "虚构电站", capacityMW: 1 };

test("年度台账逐月列出两类独立计划，区分未建与零", () => {
  const metric = (planKwh: number | null) => ({
    planKwh,
    actualKwh: null,
    dayCount: 0,
    deviationKwh: null,
    completionRate: null,
  });
  const summary = (generation: number | null, grid: number | null) => ({
    metrics: { generation: metric(generation), export: metric(grid), import: metric(null), auxiliary: metric(null) },
    calendarDays: 31,
    analysis: { limitedDays: null, curtailedKwh: null, faultLossKwh: null },
  });
  const months = Array.from({ length: 12 }, (_, index) => ({
    month: `2032-${String(index + 1).padStart(2, "0")}`,
    exportPlanVersion: index === 11 ? 2 : null,
    ...summary([0, 10005, 1][index] ?? null, index === 11 ? 309 : null),
  }));
  const [generation, grid] = planLines(site, "2032", {
    stationId: site.id,
    year: "2032",
    months,
    total: summary(10006, 309),
  });
  const cells = planCells(generation, site.name);
  assert.equal(cells.length, planHeaders.length);
  assert.deepEqual(cells.slice(2, 8), ["计划发电量", "1.0006", "0.0000", "1.0005", "0.0001", ""]);
  assert.deepEqual(planCells(grid, site.name).slice(2, 5), ["计划上网电量", "0.0309", ""]);
  assert.equal(planCells(grid, site.name)[15], "0.0309");
  assert.equal(grid.months[11].version, 2);
});

test("奖惩按月与单位分列，整分汇总并保留混合状态，结算总额留空", () => {
  const row: Assessment = {
    id: "fixture-1",
    stationId: site.id,
    month: "2032-02",
    itemId: "example",
    itemName: "虚构考核项",
    unit: "次",
    value: 2,
    kind: "reward",
    amountFen: 109,
    status: "confirmed",
    version: 2,
    registeredAt: "2032-02-07",
  };
  const groups = assessmentGroups(site, [
    row,
    { ...row, id: "fixture-2", value: 1, amountFen: 91 },
    { ...row, id: "fixture-3", kind: "penalty", status: "pending", amountFen: 105, version: 1 },
    { ...row, id: "fixture-4", unit: "分" },
    { ...row, id: "fixture-5", month: "2032-03" },
  ]);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].items.length, 3);
  assert.deepEqual(assessmentCells(groups[1], site.name).slice(5, 8), [null, null, null]);
  assert.deepEqual(assessmentCells(groups[0], site.name), [
    "2032-02",
    site.name,
    "次",
    3,
    "2.00",
    2,
    "1.05",
    null,
    "待处理 / 已确认",
  ]);
});
