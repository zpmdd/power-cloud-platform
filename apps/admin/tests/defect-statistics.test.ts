import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DefectSummary } from "../src/app/dashboard/defects/defect-detail";
import type { Defect } from "../src/app/dashboard/defects/defects";
import { Statistics } from "../src/app/dashboard/defects/statistics";
import assert from "node:assert/strict";
import test from "node:test";

const item: Defect = {
  stationId: "S1",
  id: "DEMO-01",
  categoryId: null,
  categoryName: "示例异常",
  deviceId: null,
  deviceName: "示例设备",
  deviceType: null,
  location: "",
  description: "虚构历史单",
  level: "general",
  shutdown: false,
  lostKwh: null,
  reportedAt: "2026-10-11T13:00:00+08:00",
  status: "reported",
  version: 1,
  result: "",
};

test("缺失字段和真实的同名类型分开显示，空分组不能充当清空筛选按钮", () => {
  const html = renderToStaticMarkup(
    createElement(Statistics, {
      stats: {
        stationId: "S1",
        total: 2,
        open: 2,
        byStatus: { reported: 1, submitted: 0, returned: 0, archived: 0 },
        byDeviceType: { "": 1, 未记录: 1 },
        byCategory: { "": 2 },
        byDevice: { "": 2 },
      },
      categories: [],
      records: [item, { ...item, id: "DEMO-02", deviceType: "未记录", status: JSON.parse("null") }],
      filters: { deviceType: "", categoryId: "", deviceId: "", status: "", elapsed: "", shutdown: "", recovery: "" },
      expanded: true,
      emptyMessage: "",
      drill: () => assert.fail("仅渲染"),
      onExpand: () => assert.fail("仅渲染"),
    }),
  );
  const buttons = html.match(/<button\b[\s\S]*?<\/button>/g) ?? [];
  assert.match(html, /状态不明 1 条（仅统计）/);
  const disabled = buttons.filter((part) => part.includes("未记录（仅统计）"));
  assert.equal(disabled.length, 3);
  for (const button of disabled) {
    assert.match(button, / disabled=""/);
    assert.match(button, /aria-pressed="false"/);
  }
  const named = buttons.find((part) => part.includes(">未记录<"));
  assert.ok(named);
  assert.doesNotMatch(named, / disabled=""/);
});

test("重开历史原单时明示缺失的类型和设备编号", () => {
  const html = renderToStaticMarkup(createElement(DefectSummary, { item }));
  assert.match(html, /设备类型未记录 · 示例异常/);
  assert.match(html, /示例设备 · 编号未记录/);
  assert.doesNotMatch(html, /null|undefined/);
});
