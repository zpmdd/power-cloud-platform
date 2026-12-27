import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DefectSummary } from "../src/app/dashboard/defects/defect-detail";
import { defectWorkQuery, reviewDeviceRows } from "../src/app/dashboard/defects/defect-work";
import { type Defect, reportDetails } from "../src/app/dashboard/defects/defects";
import { WorkSummary } from "../src/app/dashboard/defects/work-summary";
import { WorkTable } from "../src/app/dashboard/defects/work-table";
import assert from "node:assert/strict";
import test from "node:test";

const stationName = "虚构示例站";
const sample: Defect = {
  stationId: "DEMO",
  id: "EXAMPLE-1",
  deviceId: "D1",
  deviceName: "虚构设备甲",
  deviceType: "逆变器",
  categoryId: "C1",
  categoryName: "虚构类别",
  description: "虚构设备甲的记录",
  location: "虚构位置",
  status: "submitted",
  level: "general",
  shutdown: false,
  lostKwh: 0,
  version: 2,
  result: "虚构处理结果",
  reportedAt: "2026-02-01T09:00:00+08:00",
};

test("虚构报缺的发现人、零功率和措施可在工作列表和两种详情回看", () => {
  const fields = reportDetails(" 虚构发现人甲 ", "0", " 虚构措施记录甲 ");
  assert.deepEqual(fields, { discoveredBy: "虚构发现人甲", affectedPowerKw: 0, safetyMeasures: "虚构措施记录甲" });
  const item = { ...sample, ...fields };
  for (const view of [
    createElement(WorkTable, {
      records: [item],
      stationName,
      review: false,
      role: "operator",
      readOnly: false,
      open: () => assert.fail("仅渲染"),
    }),
    createElement(WorkSummary, { stationName, item }),
    createElement(DefectSummary, { item }),
  ]) {
    const html = renderToStaticMarkup(view);
    for (const value of ["虚构发现人甲", "0.000", "kW", "虚构措施记录甲"]) assert.ok(html.includes(value), value);
  }
});

test("消缺审核可按描述或设备名检索，同描述工单按报缺设备名区分", () => {
  const filters = { keyword: " 设备甲 ", deviceType: "", status: "", discoveredFrom: "", discoveredTo: "" };
  const params = (byName: boolean) => Object.fromEntries(new URLSearchParams(defectWorkQuery(true, filters, byName)));
  assert.deepEqual(params(false), { status: "submitted", description: "设备甲" });
  assert.deepEqual(params(true), { status: "submitted", keyword: "设备甲" });
  const other = { ...sample, id: "EXAMPLE-2", deviceId: "D2", deviceName: "虚构设备乙" };
  assert.deepEqual(reviewDeviceRows([sample, other], filters.keyword), [sample]);
});
