import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { reviewDeviceRows, reviewTypeOptions } from "../src/app/dashboard/defects/defect-work";
import { type Defect, reportDetails } from "../src/app/dashboard/defects/defects";
import { WorkTable } from "../src/app/dashboard/defects/work-table";
import assert from "node:assert/strict";
import test from "node:test";

const sample: Defect = {
  stationId: "fictional",
  id: "example-1",
  deviceId: "device-a",
  deviceName: "虚构设备甲",
  deviceType: "逆变器",
  categoryId: "category",
  categoryName: "虚构类别",
  description: "虚构记录",
  location: "虚构位置",
  status: "submitted",
  level: "general",
  shutdown: false,
  lostKwh: null,
  version: 2,
  result: "虚构处理结果",
  reportedAt: "2026-03-10T09:00:00+08:00",
};
const type = "虚构  原文甲";
const first = { ...sample, reportReviewType: type };

test("报缺摘录仅去首尾空白，空白省略，原有补充字段保留", () => {
  assert.deepEqual(reportDetails("", "0", "虚构记录", "  "), { affectedPowerKw: 0, safetyMeasures: "虚构记录" });
  assert.deepEqual(reportDetails("", "", "", "  虚构  原文甲  "), { reportReviewType: type });
});

test("待审原文去重，精确筛选与设备名称、类型取交集，清除后回到原列表", () => {
  const rows = [
    first,
    { ...first, id: "example-2", reportReviewType: "虚构  原文甲补充" },
    { ...first, id: "example-3", deviceId: "device-b", deviceName: "虚构设备乙" },
    { ...first, id: "example-4", deviceId: "device-c", deviceName: "虚构设备甲组", deviceType: "箱变" },
    { ...sample, id: "example-5" },
  ];
  assert.deepEqual(reviewTypeOptions(rows), [type, "虚构  原文甲补充"]);
  assert.deepEqual(reviewDeviceRows(rows, "设备甲", "逆变器", type), [first]);
  assert.deepEqual(reviewDeviceRows(rows, "", "", ""), rows);
});

test("消缺审核列展示虚构原文与旧单未提供，设备类型独立显示", () => {
  const html = renderToStaticMarkup(
    createElement(WorkTable, {
      records: [first, { ...sample, id: "example-2" }],
      stationName: "虚构站点",
      review: true,
      role: "manager",
      readOnly: true,
      open: () => assert.fail("仅静态展示"),
    }),
  );
  assert.match(html, /审核类型.*设备类型 · 逆变器.*<td[^>]*>虚构 {2}原文甲<\/td>.*#example-2.*未提供/);
});
