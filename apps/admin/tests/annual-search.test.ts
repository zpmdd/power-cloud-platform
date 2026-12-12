import type { Defect } from "../src/app/dashboard/defects/defects";
import type { InspectionList } from "../src/app/dashboard/inspections/inspection";
import type { ProductionTask } from "../src/app/dashboard/production/production";
import { allPlans, annualRows, planChoice, summarize } from "../src/app/dashboard/records/records";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "S1";
const first = "a0123456789abc0000abcdef9876543f";
const second = "a0123456789abc1111abcdef9876543f";
const at = "2026-12-28T10:00:00+08:00";

test("名称候选与全部范围分开，保留空白、特殊前缀与长名称原文", () => {
  for (const name of ["全部工作计划", "全部生产方案", "虚构  计划", "「全部工作计划」", "#原文", "生产".repeat(80)]) {
    assert.equal(planChoice(name), `「${name}」`);
    assert.ok(!["全部工作计划", "全部生产方案"].includes(planChoice(name)));
  }
});
const common = {
  id: first,
  stationId,
  planId: "P1",
  title: "虚构巡视A",
  workPlan: "虚构工作计划A",
  plannedDate: "2027-01-02",
  plannedEndDate: "2027-01-06",
  status: "archived" as const,
  version: 7,
  result: "虚构已完成",
  assignedAt: at,
  updatedAt: at,
  submitCount: 3,
  returnCount: 2,
};
const list: InspectionList = {
  stationId,
  workPlans: ["没有实际记录的虚构计划"],
  items: [
    common,
    {
      ...common,
      id: second,
      workPlan: "虚构工作计划B",
      title: "虚构巡视B",
      status: "assigned",
      version: 1,
      result: "",
      submitCount: 0,
      returnCount: 0,
    },
  ],
  summary: {
    total: 2,
    byStatus: { assigned: 1, archived: 1, returned: 0, submitted: 0 },
    executedCount: 1,
    returnedTaskCount: 1,
    returnCount: 2,
    executionRate: 50,
    archiveRate: 50,
  },
};
const january = { year: "2027", from: "2027-01-06", to: "2027-01-08" };

test("巡检按派单归年，工作计划、任务名和编号可单查或与计划期、状态叠加", () => {
  const rows = annualRows(list, stationId, "inspections", "2026");
  assert.ok(rows);
  assert.deepEqual(annualRows(list, stationId, "inspections", "2027"), []);
  const workPlan = common.workPlan;
  for (const query of [workPlan, "  虚构巡视a ", first.toUpperCase(), `#${first}`, "# 0000"]) {
    const found = summarize(rows, 12, "all", query, january);
    assert.deepEqual(
      found.selected.map((row) => row.id),
      [first],
    );
    assert.equal(found.counts[11], 2);
    assert.equal(found.archived, 1);
    assert.equal(found.inMonth, 1);
    assert.deepEqual(found.byStatus, { archived: 1 });
    assert.deepEqual(found.planNames, [workPlan, "虚构工作计划B"]);
  }
  assert.equal(summarize(rows, 0, "all", "虚构巡视").selected.length, 2);
  assert.equal(summarize(rows, 0, "all", "#虚构巡视").selected.length, 0);
  assert.equal(summarize(rows, 0, "all", "12345").selected.length, 2);
  assert.equal(summarize(rows, 12, "assigned", "", january, workPlan).selected.length, 0);
  assert.equal(summarize(rows, 12, "archived", "虚构巡视B", january, workPlan).selected.length, 0);
  assert.equal(summarize(rows, 12, "archived", "巡视", january, workPlan).selected.length, 1);
  assert.equal(summarize(rows, 12, "all", "", { ...january, from: "2027-01-07" }, workPlan).selected.length, 0);
  assert.equal(summarize(rows, 11, "all", "", january, workPlan).selected.length, 0);
  assert.equal(summarize(rows, 0, "all", "", allPlans, "虚构工作计划").selected.length, 0);
  assert.equal(summarize(rows, 0, "all", "").selected.length, 2);
  assert.equal(annualRows(list, "S2", "inspections", "2026"), undefined);
  assert.equal(
    annualRows({ ...list, items: [common, { ...common, stationId: "S2" }] }, stationId, "inspections", "2026"),
    undefined,
  );
});

test("旧巡检单缺原工作计划时仍可查标题，不能以占位文字和现行方案命中", () => {
  const rows = annualRows(
    { ...list, items: [{ ...common, workPlan: undefined, plannedDate: undefined }] },
    stationId,
    "inspections",
    "2026",
  );
  assert.ok(rows);
  const found = summarize(rows, 0, "all", common.title);
  assert.deepEqual(found.planNames, []);
  assert.equal(found.selected[0].inspectionPlan?.workPlan, "未记录");
  assert.equal(summarize(rows, 0, "all", "未记录").selected.length, 0);
  assert.equal(summarize(rows, 0, "all", list.workPlans?.[0] ?? "").selected.length, 0);
  assert.equal(summarize(rows, 0, "all", "P1").selected.length, 0);
});

test("生产按开始日归年，同名快照可按原号区分，并保留标题与方案的分别检索", () => {
  const task: ProductionTask = {
    id: first,
    stationId,
    planId: "P1",
    planName: "虚构年末计划",
    title: "虚构跨年工作",
    status: "assigned",
    startDate: "2026-12-31",
    endDate: "2027-01-03",
    result: "",
    version: 1,
    history: [],
    category: "示例",
    cycle: "年",
    items: [],
    itemResults: {},
  };
  const tasks = [task, { ...task, id: second, title: "虚构第二项", planId: "P2" }];
  const rows = annualRows(tasks, stationId, "production", "2026");
  assert.ok(rows);
  assert.deepEqual(annualRows(tasks, stationId, "production", "2027"), []);
  assert.equal(summarize(rows, 0, "all", "年末").selected.length, 2);
  assert.deepEqual(summarize(rows, 0, "all", "").planNames, [task.planName]);
  assert.deepEqual(
    summarize(rows, 12, "assigned", "跨年", allPlans, task.planName).selected.map((x) => x.id),
    [first],
  );
  assert.deepEqual(
    summarize(rows, 12, "all", `#${second}`, allPlans, task.planName).selected.map((x) => x.id),
    [second],
  );
  assert.equal(annualRows(tasks, stationId, "defects", "2026"), undefined);
});

test("缺陷沿用编号筛选，不把描述、结果或设备名当任务名", () => {
  const defect: Defect = {
    id: first,
    stationId,
    deviceId: "D1",
    deviceName: "虚构设备",
    deviceType: "示例",
    categoryId: "C1",
    categoryName: "示例分类",
    description: "虚构描述",
    location: "虚构区域",
    level: "general",
    shutdown: false,
    lostKwh: null,
    reportedAt: at,
    status: "reported",
    version: 1,
    result: "虚构结果",
  };
  const rows = annualRows([defect], stationId, "defects", "2026");
  assert.ok(rows);
  assert.equal(summarize(rows, 0, "all", `#${first}`).selected.length, 1);
  assert.equal(summarize(rows, 0, "all", "虚构").selected.length, 0);
  assert.deepEqual(summarize(rows, 0, "all", "").planNames, []);
});
