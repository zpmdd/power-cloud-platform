import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { StationRecordList } from "../src/app/dashboard/assets/station-records";
import type { Defect } from "../src/app/dashboard/defects/defects";
import type { ProductionTask } from "../src/app/dashboard/production/production";
import { annualRows, type Section, type Source } from "../src/app/dashboard/records/records";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "fictional-station";
const at = "2026-12-30T08:15:00+08:00";
const base = { stationId, version: 1, result: "" };

function list(section: Section, data: Source, filters: { status: string; query: string; choice: string }) {
  const rows = annualRows(data, stationId, section, "2026");
  assert.ok(rows);
  const html = renderToStaticMarkup(
    createElement(StationRecordList, { rows, section, filters, setFilters: () => undefined, reload: () => undefined }),
  );
  assert.match(html, /符合 1 条/);
  return html;
}

test("虚构生产原单按编号、方案与当前状态筛选，展示计划起止", () => {
  const task: ProductionTask = {
    ...base,
    id: "demo-01",
    planId: "demo-plan",
    title: "虚构检修",
    category: "虚构类别",
    cycle: "年",
    planName: "虚构年度方案",
    startDate: "2026-12-31",
    endDate: "2027-01-03",
    status: "assigned",
    items: [],
    itemResults: {},
    history: [],
  };
  const html = list(
    "production",
    [
      task,
      { ...task, id: "demo-02" },
      { ...task, id: "demo-01B", status: "submitted" },
      { ...task, id: "demo-01C", planName: "虚构月度方案" },
    ],
    { status: "assigned", query: "#demo-01", choice: task.planName },
  );
  const filtered = list("production", [task, { ...task, id: "demo-02", category: "虚构培训" }], {
    status: "all",
    query: "类别",
    choice: "",
  });
  assert.match(filtered, /任务类别 虚构类别/);
  assert.match(html, /生产方案 虚构年度方案/);
  assert.match(html, /2026-12-31.*至.*2027-01-03/);
  assert.match(html, /待填报/);
});

test("虚构巡检以派单日归年，按工作计划和名称检索跨年记录", () => {
  const task = {
    ...base,
    id: "demo-task",
    planId: "demo-plan",
    title: "虚构外观巡视",
    workPlan: "虚构巡视计划",
    assignedAt: at,
    updatedAt: at,
    plannedDate: "2027-01-02",
    plannedEndDate: "2027-01-04",
    status: "assigned" as const,
    submitCount: 0,
    returnCount: 0,
  };
  const html = list(
    "inspections",
    {
      stationId,
      items: [task, { ...task, id: "demo-other", workPlan: "虚构复查计划" }],
      summary: {
        total: 2,
        byStatus: { assigned: 2, submitted: 0, returned: 0, archived: 0 },
        executedCount: 0,
        returnedTaskCount: 0,
        returnCount: 0,
        executionRate: 0,
        archiveRate: 0,
      },
    },
    { status: "all", query: "外观", choice: task.workPlan },
  );
  assert.match(html, /工作计划 虚构巡视计划/);
  assert.match(html, /派单日 .*2026-12-30/);
  assert.match(html, /2027-01-02 至 2027-01-04/);
});

test("虚构缺陷按设备类型和描述筛选，保留类别、位置与发现至恢复摘要", () => {
  const defect: Defect = {
    ...base,
    id: "demo-defect",
    deviceId: "demo-device",
    deviceName: "虚构设备甲",
    deviceType: "虚构仪表",
    categoryId: "demo-category",
    categoryName: "虚构外观类别",
    location: "虚构分区甲",
    description: "读数模糊",
    level: "general",
    shutdown: false,
    lostKwh: null,
    status: "archived",
    reportedAt: at,
    discoveredAt: "2026-12-30T08:00:00+08:00",
    recoveredAt: "2026-12-30T09:30:00+08:00",
    recoverySeconds: 5400,
  };
  const html = list(
    "defects",
    [defect, { ...defect, id: "demo-other", deviceId: "demo-device-b", deviceType: "虚构面板" }],
    { status: "archived", query: "模糊", choice: "虚构仪表" },
  );
  assert.match(html, /设备类型 虚构仪表.*虚构外观类别.*虚构分区甲/);
  assert.match(html, /发现时间.*08:00:00.*本次恢复时刻.*09:30:00.*1 小时 30 分 0 秒/);
});
