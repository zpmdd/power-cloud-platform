import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ReviewRecords } from "../src/app/dashboard/defects/defect-timeline";
import type { Detail } from "../src/app/dashboard/defects/defects";
import { WorkSummary } from "../src/app/dashboard/defects/work-summary";
import { DefectFields } from "../src/app/dashboard/knowledge/work-detail";
import assert from "node:assert/strict";
import test from "node:test";

const at = "2026-03-10T09:00:00+08:00";
const item: Detail = {
  stationId: "fictional",
  id: "example",
  deviceId: "sample-device",
  deviceName: "虚构设备",
  deviceType: "逆变器",
  categoryId: "sample",
  categoryName: "虚构类别",
  description: "虚构记录",
  location: "虚构位置",
  level: "general",
  status: "archived",
  version: 5,
  result: "虚构处理结果",
  shutdown: false,
  lostKwh: null,
  reportedAt: at,
  history: [
    { action: "report", version: 1, status: "reported", role: "operator", at, note: "虚构报缺" },
    { action: "submit", version: 2, status: "submitted", role: "operator", at, note: "虚构首次提交" },
    { action: "return", version: 3, status: "returned", role: "reviewer", at, note: "虚构退回说明" },
    { action: "submit", version: 4, status: "submitted", role: "operator", at, note: "虚构再次提交" },
    { action: "archive", version: 5, status: "archived", role: "reviewer", at, note: "虚构归档说明" },
  ],
};

function review(history?: Detail["history"]) {
  return renderToStaticMarkup(createElement(ReviewRecords, { defectId: item.id, history }));
}

test("第二步按原单顺序只读展示已有退回和归档记录", () => {
  const html = review(item.history);
  assert.match(html, /本机记录/);
  assert.match(html, /退回补充.*V3.*虚构退回说明.*审核归档.*V5.*虚构归档说明/);
  assert.doesNotMatch(html, /虚构报缺|虚构首次提交|虚构再次提交|<button/);
});

test("尚无审核事件与原单未提供历史分别说明", () => {
  assert.match(review(item.history.slice(0, 2)), /本单暂无退回或归档记录/);
  assert.match(review(), /当前原单未提供处理历史/);
});

test("两处原单默认打开第一步并提供第二步入口，原有附件和完整时间线保留", () => {
  const stationName = "虚构站点";
  const summary = renderToStaticMarkup(createElement(WorkSummary, { item, history: item.history, stationName }));
  const shared = renderToStaticMarkup(createElement(DefectFields, { row: item, order: item, stationName }));
  for (const html of [summary, shared]) {
    assert.match(html, /<button[^>]*data-state="active"[^>]*>第一步<\/button>/);
    assert.match(html, /<button(?![^>]* disabled="")[^>]*data-state="inactive"[^>]*>第二步<\/button>/);
  }
  assert.match(summary, /暂无开始或进展记录.*提交审核 V2.*重新提交 V4/);
  assert.doesNotMatch(summary, /提交审核附件|姓名未提供|本步附图/);
  assert.match(shared, /虚构报缺.*虚构首次提交.*虚构退回说明.*虚构再次提交.*虚构归档说明/);
});
