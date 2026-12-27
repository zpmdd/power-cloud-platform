import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ExecutionGrid, MonthlyTable } from "../src/app/dashboard/inspections/execution";
import { type Group, organizationRows, type Totals } from "../src/app/dashboard/inspections/execution-data";
import { type Inspection, matchesRetention } from "../src/app/dashboard/inspections/inspection";
import { RecordBody } from "../src/app/dashboard/records/record-detail";
import { annualList, summarize } from "../src/app/dashboard/records/records";
import type { InspectionReading } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "fictional-station";
const original = { plannedDate: "2027-01-02", plannedEndDate: "2027-01-02" };
const adjusted = { plannedDate: "2027-02-03", plannedEndDate: "2027-02-05" };
const item: Inspection = {
  stationId,
  id: "fictional-order",
  title: "虚构图卡巡检",
  planId: "fictional-plan",
  planVersion: 2,
  workPlan: "虚构月度计划",
  cycle: "每月",
  workYear: "2027",
  ...adjusted,
  assignedAt: "2026-12-31T18:10:00+00:00",
  updatedAt: "2027-02-01T08:10:00+08:00",
  status: "assigned",
  version: 3,
  result: "",
  answers: [],
  submitCount: 0,
  returnCount: 0,
  readOnly: true,
  withdrawn: true,
  inspectionItems: [
    {
      id: "color",
      standardId: "fictional-standard",
      standardVersion: 1,
      standardName: "虚构图卡标准",
      target: "示例图卡",
      name: "颜色",
      standard: "与图例一致",
      method: "目视",
      inputType: "text",
      options: [],
      example: "",
    },
  ],
};
const retained: Totals = {
  total: 0,
  issuedCount: 1,
  effectiveCount: 0,
  withdrawnCount: 1,
  byStatus: { assigned: 0, submitted: 0, returned: 0, archived: 0 },
  executedCount: 0,
  inProgressCount: 0,
  returnCount: 0,
  returnedTaskCount: 0,
  executionRate: null,
  archiveRate: null,
};

test("虚构跨年首派按东八区归一月，按原号和调后计划查年度留存", () => {
  const data = { stationId, summary: retained, items: [], withdrawnItems: [item] };
  assert.deepEqual(annualList(data, stationId, "inspections", "2027"), []);
  const rows = annualList(data, stationId, "inspections", "2027", true);
  assert.ok(rows);
  const result = summarize(rows, 1, "all", "#fictional-order", { year: "2027", from: "2027-02-05", to: "2027-02-05" });
  assert.deepEqual(
    result.selected.map((r) => [r.day, r.id, r.status]),
    [["2027-01-01", item.id, "withdrawn"]],
  );
  assert.equal(result.archived, 0);
});

test("虚构原号按留存版回读首派、调期和撤派，保留原项目与原因", () => {
  const record: InspectionReading & Inspection = {
    ...item,
    originalSchedule: original,
    history: [
      { action: "assign", role: "operator", at: item.assignedAt, note: item.title },
      {
        action: "reschedule",
        role: "operator",
        at: "2027-01-01T08:00:00+08:00",
        note: "虚构改期",
        before: original,
        after: adjusted,
      },
      { action: "withdraw", role: "operator", at: item.updatedAt, note: "虚构重复安排", before: adjusted },
    ],
  };
  assert.ok(matchesRetention(item, record));
  const html = renderToStaticMarkup(createElement(RecordBody, { record }));
  for (const label of [
    "已撤派 · 只读",
    item.id,
    "V3",
    "2027-01-01 02:10:00",
    "首次计划 2027-01-02",
    "虚构图卡标准",
    "调期原因 · 虚构改期",
    "撤派前计划 2027-02-03 至 2027-02-05",
    "撤派原因 · 虚构重复安排",
  ])
    assert.ok(html.includes(label), label);
});

test("虚构巡检有效数保持原分母，区间与组织横表保留仅有撤派的月份", () => {
  const done = {
    ...retained,
    total: 1,
    issuedCount: 2,
    effectiveCount: 1,
    byStatus: { ...retained.byStatus, archived: 1 },
    executedCount: 1,
    executionRate: 100,
    archiveRate: 100,
  };
  const group: Group = {
    taskType: "inspection",
    dateField: "assignedAt",
    summary: done,
    byMonth: [
      { month: "2027-01", ...retained },
      { month: "2027-02", ...done, issuedCount: undefined, withdrawnCount: undefined, effectiveCount: undefined },
    ],
  };
  const html = renderToStaticMarkup(createElement(MonthlyTable, { group }));
  assert.match(html, /累计派发 2 单 · 有效 1 单 · 已核撤派 1 单/);
  assert.match(html, /100\.00%/);
  const rows = organizationRows([
    {
      organization: {
        projectId: "fictional",
        owner: "虚构业主",
        project: "虚构项目部",
        productionDepartment: null,
        excludedProductionCount: 0,
      },
      groups: [group],
    },
  ]);
  const grid = renderToStaticMarkup(createElement(ExecutionGrid, { rows, showType: false }));
  assert.match(grid, /巡检累计派发.*巡检有效单.*巡检已撤派/);
  assert.match(grid, />1<\/td><td>0<\/td><td>1<\/td>/);
});
