import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Detail } from "../src/app/dashboard/defects/defects";
import {
  departmentMarkText,
  emptyResult,
  HistoricalResultFields,
  progressExtract,
} from "../src/app/dashboard/defects/historical-result";
import { WorkSummary } from "../src/app/dashboard/defects/work-summary";
import { DefectFields } from "../src/app/dashboard/knowledge/work-detail";
import assert from "node:assert/strict";
import test from "node:test";

const sourceNote = "虚构原单甲";
const at = "2026-03-10T09:00:00+08:00";
const step = {
  action: "progress",
  version: 2,
  status: "reported",
  role: "operator",
  at,
  note: "虚构进展",
  departmentMark: { value: false, sourceNote },
} as const;

test("单独摘录否，两处原单详情显示同一标记且不提交合格或逾期结果", () => {
  const draft = { ...emptyResult, departmentMark: false, sourceNote };
  const form = renderToStaticMarkup(
    createElement(HistoricalResultFields, { value: draft, onChange: () => undefined, disabled: false }),
  );
  assert.match(form, /部门标记（原单）/);
  const extract = progressExtract(draft);
  assert.equal(extract.historicalResult, undefined);
  assert.deepEqual(extract.departmentMark, step.departmentMark);
  const item: Detail = {
    stationId: "fictional",
    id: "example",
    deviceId: "example-device",
    deviceName: "虚构设备",
    deviceType: "逆变器",
    categoryId: "sample",
    categoryName: "虚构类别",
    description: "虚构记录",
    location: "虚构位置",
    level: "general",
    status: "reported",
    version: 2,
    result: "",
    shutdown: false,
    lostKwh: null,
    reportedAt: at,
    history: [
      { action: "report", status: "reported", role: "operator", version: 1, at, note: "" },
      { ...step, ...extract },
    ],
  };
  const stationName = "虚构站点";
  for (const view of [
    createElement(WorkSummary, { item, history: item.history, stationName }),
    createElement(DefectFields, { row: item, order: item, stationName }),
  ]) {
    assert.match(renderToStaticMarkup(view), /部门标记（原单）<\/dt><dd[^>]*>否<\/dd>/);
  }
});

test("虚构进展按轮次回看标记，退回后重录，普通进展保留，明确未登记显示横线", () => {
  assert.equal(departmentMarkText(), "—");
  assert.equal(progressExtract({ ...emptyResult, qualified: true, sourceNote }).departmentMark, undefined);
  const history: Detail["history"] = [
    step,
    { action: "submit", version: 3, status: "submitted", role: "operator", at, note: "虚构提交" },
    { action: "return", version: 4, status: "returned", role: "reviewer", at, note: "虚构退回" },
  ];
  assert.equal(departmentMarkText(history), "—");
  const recorded = progressExtract({
    ...emptyResult,
    departmentMark: true,
    sourceNote,
    qualified: true,
    completedLate: false,
  });
  assert.deepEqual(recorded.historicalResult, { qualified: true, completedLate: false, sourceNote });
  history.push({ ...step, version: 5, status: "returned", ...recorded });
  history.push({ ...step, version: 6, status: "returned", departmentMark: undefined });
  assert.equal(departmentMarkText(history), "是");
  history.push({
    ...step,
    version: 7,
    status: "returned",
    ...progressExtract({ ...emptyResult, departmentMark: null, sourceNote }),
  });
  assert.equal(departmentMarkText(history), "—");
  assert.equal(history[0].departmentMark?.value, false);
});
