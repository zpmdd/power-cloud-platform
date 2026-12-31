import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { Timeline } from "../src/app/dashboard/defects/defect-timeline";
import type { Defect, Detail } from "../src/app/dashboard/defects/defects";
import { WorkSummary } from "../src/app/dashboard/defects/work-summary";
import { WorkTable } from "../src/app/dashboard/defects/work-table";
import assert from "node:assert/strict";
import test from "node:test";

const stationName = "虚构示例站";
const item: Defect = {
  stationId: "DEMO",
  id: "EXAMPLE-1",
  deviceId: "D1",
  deviceName: "虚构设备甲",
  deviceType: "逆变器",
  categoryId: "C1",
  categoryName: "虚构类别",
  description: "虚构缺陷记录",
  location: "虚构位置",
  level: "general",
  status: "submitted",
  version: 5,
  shutdown: false,
  lostKwh: null,
  result: "虚构补充记录",
  discoveredAt: "2026-02-01T08:00:00+08:00",
  reportedAt: "2026-02-01T08:15:00+08:00",
  recoveredAt: "2026-02-01T01:30:00Z",
  recoverySeconds: 5400,
};

test("工作台列表与详情按发现至本次恢复显示小时，待消缺单保留空值", () => {
  const pending: Defect = {
    ...item,
    id: "EXAMPLE-2",
    version: 1,
    status: "reported",
    result: "",
    recoveredAt: null,
    recoverySeconds: null,
  };
  const list = renderToStaticMarkup(
    createElement(WorkTable, {
      stationName,
      records: [item, pending],
      review: false,
      role: "operator",
      readOnly: false,
      open: () => assert.fail("仅渲染"),
    }),
  );
  const detail = renderToStaticMarkup(createElement(WorkSummary, { item, stationName }));
  assert.match(list, /故障时长（h）.*EXAMPLE-1.*>1\.5<.*EXAMPLE-2.*发现至本次记录恢复[^>]*>—</);
  assert.match(detail, /09:30:00.*故障时长（h）.*>1\.5<.*按发现至本次记录恢复计算/);
  assert.match(detail, /当前原单未提供处理历史/);
  assert.doesNotMatch(detail, /姓名未提供|附图未提供|本步附图/);
});

const photo = (id: string) => ({ id, name: "虚构示例.png", mime: "image/png" as const, size: 160 });

test("虚构待审核单进展无图、提交一张图，步骤和时间线各保留一个对应入口", () => {
  const pending = { ...item, version: 3, result: "虚构处理结果" };
  const history: Detail["history"] = [
    {
      version: 1,
      action: "report",
      status: "reported",
      role: "operator",
      at: pending.reportedAt,
      note: pending.description,
    },
    {
      version: 2,
      action: "progress",
      status: "reported",
      role: "operator",
      at: "2026-02-01T08:35:00+08:00",
      note: "虚构进展",
      photos: [],
    },
    {
      version: 3,
      action: "submit",
      status: "submitted",
      role: "operator",
      at: "2026-02-01T09:45:00+08:00",
      note: pending.result,
      recoveredAt: pending.recoveredAt,
      recoverySeconds: pending.recoverySeconds,
      photos: [photo("P1")],
    },
  ];
  const summary = renderToStaticMarkup(createElement(WorkSummary, { item: pending, stationName, history }));
  const timeline = renderToStaticMarkup(createElement(Timeline, { defectId: pending.id, history }));
  assert.match(summary, /处理进展 V2.*无附图.*虚构进展.*提交审核 V3.*本步附图 · 1 张/);
  assert.match(timeline, /虚构进展.*虚构处理结果.*V3 · 提交审核附图.*本步附图 · 1 张/);
  for (const html of [summary, timeline]) assert.equal(html.match(/本步附图/g)?.length, 1);
});

test("同一虚构工单按版列出进展、提交和重新提交，岗位、时刻与附图对应", () => {
  const history: Detail["history"] = [
    { version: 1, action: "report", status: "reported", role: "operator", at: item.reportedAt, note: item.description },
    {
      version: 2,
      action: "progress",
      status: "reported",
      role: "operator",
      at: "2026-02-01T08:35:00+08:00",
      note: "虚构进展",
      photos: [photo("P1")],
    },
    {
      version: 3,
      action: "submit",
      status: "submitted",
      role: "operator",
      at: "2026-02-01T09:15:00+08:00",
      note: "虚构提交",
      photos: [photo("P2"), photo("P3")],
    },
    {
      version: 4,
      action: "return",
      status: "returned",
      role: "reviewer",
      at: "2026-02-01T09:20:00+08:00",
      note: "虚构意见",
    },
    {
      version: 5,
      action: "submit",
      status: "submitted",
      role: "operator",
      at: "2026-02-01T09:45:00+08:00",
      note: item.result,
      recoveredAt: item.recoveredAt,
      recoverySeconds: item.recoverySeconds,
    },
  ];
  const detail = renderToStaticMarkup(createElement(WorkSummary, { item, stationName, history }));
  const steps = [...detail.matchAll(/<section aria-label="([^"]+)"[^>]*>(.*?)<\/section>/g)];
  assert.deepEqual(
    steps.map(([, label]) => label),
    ["处理进展 V2", "提交审核 V3", "重新提交 V5"],
  );
  assert.match(steps[0][2], /处理进展 V2.*运行员岗位.*08:35:00.*本步附图 · 1 张.*虚构进展/);
  assert.match(steps[1][2], /提交审核 V3.*运行员岗位.*09:15:00.*本步附图 · 2 张/);
  assert.match(steps[2][2], /重新提交 V5.*运行员岗位.*09:45:00.*附图未提供/);
  assert.doesNotMatch(detail, /提交审核附件|>附件<|姓名未提供|>处理进展</);
  assert.equal(detail.match(/本步附图/g)?.length, 2);
  const timeline = renderToStaticMarkup(createElement(Timeline, { defectId: item.id, history }));
  assert.match(timeline, /V2 · 处理进展附图.*本步附图 · 1 张.*V3 · 提交审核附图.*本步附图 · 2 张/);
  assert.equal(timeline.match(/本步附图/g)?.length, 2);
});
