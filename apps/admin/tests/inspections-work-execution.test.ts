import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ExecutionGrid } from "../src/app/dashboard/inspections/execution";
import {
  executionCsv,
  type Group,
  monthCells,
  organizationRows,
  type WorkReport,
} from "../src/app/dashboard/inspections/execution-data";
import assert from "node:assert/strict";
import test from "node:test";

const organization: WorkReport["organization"] = {
  productionDepartment: "虚构生产部",
  project: "虚构项目部",
  projectId: "sample-project",
  owner: "虚构业主",
  excludedProductionCount: 0,
};
const summary = {
  total: 5,
  executedCount: 4,
  inProgressCount: 2,
  returnedTaskCount: 1,
  returnCount: 1,
  executionRate: 80,
  archiveRate: 40,
  byStatus: { assigned: 1, returned: 1, submitted: 1, archived: 2 },
};
const group: Group = {
  taskType: "production",
  dateField: "startDate",
  summary,
  byMonth: [
    { month: "2027-02", ...summary },
    {
      month: "2027-03",
      total: 0,
      executedCount: 0,
      inProgressCount: 0,
      returnedTaskCount: 0,
      returnCount: 0,
      executionRate: null,
      archiveRate: null,
      byStatus: { assigned: 0, returned: 0, submitted: 0, archived: 0 },
    },
  ],
};

test("同生产部同项目跨站汇总，完成取归档并保留空月", () => {
  const reports = [organization, organization, { ...organization, productionDepartment: null }].map((org) => ({
    organization: org,
    groups: [group],
  }));
  const rows = organizationRows(reports);
  assert.equal(rows.length, 2);
  assert.deepEqual(monthCells(rows[0].months[0]), [10, 4, 2, 4]);
  assert.deepEqual(monthCells(rows[1].months[0]), [5, 2, 1, 2]);
  assert.deepEqual(monthCells(rows[0].months[1]), [null, null, null, null]);
  const html = renderToStaticMarkup(createElement(ExecutionGrid, { rows, showType: false }));
  assert.match(html, /生产部.*项目部.*2027 年 2 月.*2027 年 3 月/);
  assert.match(html, /虚构生产部.*虚构项目部.*>10<\/td><td>4<\/td><td>2<\/td><td>4<\/td>/);
  assert.match(html, /未登记/);
});

test("全部任务横表按类型分行，下载保留两层表头和空白任务格", () => {
  const inspection: Group = { ...group, taskType: "inspection", dateField: "assignedAt" };
  const rows = organizationRows([{ organization, groups: [group, inspection] }]);
  const [top, sub, production, patrol] = executionCsv(rows, true).split("\r\n");
  assert.ok(top.startsWith('\uFEFF"生产部","项目部","任务类型","2027 年 2 月"'));
  assert.match(sub, /"总任务","已完成","未审核","执行中"/);
  assert.equal(production, '"虚构生产部","虚构项目部","生产任务",5,2,1,2,,,,');
  assert.equal(patrol, '"虚构生产部","虚构项目部","巡检任务",5,2,1,2,,,,');
});
