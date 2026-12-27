import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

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
});

test("同一虚构工单分步列出进展、提交及重新提交附件，操作人和时间随当步显示", () => {
  const photo = (id: string) => ({ id, name: "虚构示例.png", mime: "image/png" as const, size: 160 });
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
  assert.match(detail, /处理进展 V2.*本步附图 · 1 张.*姓名未提供（运行员岗位）.*08:35:00/);
  assert.match(detail, /提交审核 V3.*本步附图 · 2 张.*09:15:00/);
  assert.match(detail, /重新提交 V5<\/span>未提供.*09:45:00/);
  assert.equal(detail.match(/本步附图/g)?.length, 2);
});
