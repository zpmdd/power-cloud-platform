import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { EstimatedHours, FaultHours, FaultHoursNote } from "../src/app/dashboard/defects/current-duration";
import { defectWorkQuery, reviewDeviceRows } from "../src/app/dashboard/defects/defect-work";
import type { Defect, Detail } from "../src/app/dashboard/defects/defects";
import { runningPeriod, secondsSinceDiscovery } from "../src/app/dashboard/defects/elapsed";
import { WorkTable } from "../src/app/dashboard/defects/work-table";
import type { KnowledgeCase } from "../src/app/dashboard/knowledge/case-info";
import { faultHours } from "../src/app/dashboard/knowledge/work-data";
import { DefectFields } from "../src/app/dashboard/knowledge/work-detail";
import assert from "node:assert/strict";
import test from "node:test";

const record = {
  stationId: "fictional",
  id: "demo-1",
  deviceId: "D1",
  deviceName: "虚构设备甲",
  deviceType: "逆变器",
  categoryId: "demo-category",
  categoryName: "虚构类别",
  description: "虚构告警",
  location: "虚构位置",
  discoveredAt: "2026-02-01T08:00:00+08:00",
  reportedAt: "2026-02-01T08:10:00+08:00",
  recoveredAt: "2026-02-01T01:09:00Z",
  recoverySeconds: 4140,
  result: "虚构处理结果",
};
const order: Defect = {
  ...record,
  status: "submitted",
  level: "general",
  version: 2,
  shutdown: false,
  lostKwh: null,
};

test("工作台与共享案例统一按实际起止保留一位小数", () => {
  const archived: KnowledgeCase = {
    ...record,
    source: "defect",
    sourceVersion: 3,
    version: 1,
    shared: true,
    changedAt: null,
    archivedAt: "2026-02-01T10:00:00+08:00",
    elapsedSeconds: 6600,
    currentCategoryName: record.categoryName,
    categoryEnabled: true,
    categoryVersion: 1,
    limitHours: null,
    limitStatus: null,
  };
  assert.match(renderToStaticMarkup(createElement(FaultHours, { item: order })), />1\.2</);
  assert.equal(faultHours(archived), "1.2");
});

test("待消缺和退回单保留故障时长实录占位，本机估算另起一行", () => {
  const pending: Defect = {
    ...order,
    version: 1,
    result: "",
    status: "reported",
    recoveredAt: null,
    recoverySeconds: null,
  };
  assert.equal(faultHours(pending), "—");
  const now = Date.parse("2026-02-01T10:00:00+08:00");
  assert.equal(faultHours(pending, now), "约 2.0");
  const returned: Defect = { ...pending, id: "demo-2", status: "returned", version: 3 };
  const list = renderToStaticMarkup(
    createElement(WorkTable, {
      records: [pending, returned],
      stationName: "虚构示例站",
      role: "operator",
      review: false,
      readOnly: false,
      open: () => undefined,
    }),
  );
  assert.match(list, /实录[^>]*>—<\/span><\/td><td>.*待消缺.*实录[^>]*>—<\/span><\/td><td>.*已退回/);
  // 静态渲染尚未订阅页面时钟，单独按虚构参考时刻核对估算行。
  const period = runningPeriod(returned);
  assert.ok(period);
  const seconds = secondsSinceDiscovery(period, now);
  assert.ok(seconds !== null);
  const estimate = renderToStaticMarkup(createElement(EstimatedHours, { seconds }));
  assert.match(estimate, /class="[^"]*block[^"]*"[^>]*>本机估算<br\/>约 2\.0 h/);
  assert.match(renderToStaticMarkup(createElement(FaultHoursNote)), /同列下方的本机估算.*不计入故障时长实录/);
});

test("审核按登记的设备类型与描述或设备名称交集显示", () => {
  const filters = { deviceType: "逆变器", keyword: "告警", status: "", discoveredFrom: "", discoveredTo: "" };
  const rows = [
    order,
    { ...order, id: "demo-2", deviceId: "D2", deviceType: "箱变" },
    { ...order, id: "demo-3", deviceId: "D3", deviceName: "虚构设备乙" },
  ];
  const query = new URLSearchParams(defectWorkQuery(true, filters));
  assert.equal(query.get("description"), "告警");
  assert.equal(query.get("status"), "submitted");
  assert.deepEqual(reviewDeviceRows(rows, "", filters.deviceType), [order, rows[2]]);
  const byName = new URLSearchParams(defectWorkQuery(true, { ...filters, keyword: "设备甲" }, true));
  assert.equal(byName.get("keyword"), "设备甲");
  assert.deepEqual(reviewDeviceRows(rows, "设备甲", filters.deviceType), [order]);
});

test("共享管理中操作人留空，操作时间和时间线取原单提交记录", () => {
  const at = "2026-02-01T09:15:00+08:00";
  const detail: Detail = {
    ...order,
    history: [
      {
        action: "report",
        role: "operator",
        status: "reported",
        version: 1,
        at: order.reportedAt,
        note: order.description,
      },
      {
        action: "submit",
        role: "operator",
        status: "submitted",
        version: 2,
        at,
        note: order.result,
        recoveredAt: order.recoveredAt,
        recoverySeconds: order.recoverySeconds,
      },
    ],
  };
  const html = renderToStaticMarkup(
    createElement(DefectFields, { stationName: "虚构示例站", row: order, order: detail }),
  );
  assert.match(html, /操作人<\/dt><dd><\/dd>/);
  assert.match(html, /操作时间<\/dt><dd>2026-02-01 09:15:00<\/dd>/);
  assert.match(html, /运行员 · V2.*2026-02-01 09:15:00/);
});
