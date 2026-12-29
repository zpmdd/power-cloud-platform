import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  confirmedWithdrawal,
  type Defect,
  matchesWithdrawalTarget,
  type OrderDetail,
} from "../src/app/dashboard/defects/defects";
import { runningPeriod } from "../src/app/dashboard/defects/elapsed";
import { WithdrawnRecord } from "../src/app/dashboard/defects/withdrawal-record";
import { singleSelection, WithdrawalAction, WorkTable } from "../src/app/dashboard/defects/work-table";
import { RecordBody } from "../src/app/dashboard/records/record-detail";
import { renderCommands } from "./defect-menu";
import assert from "node:assert/strict";
import test from "node:test";

const before = { description: "虚构现象甲", location: "虚构位置甲" };
const after = { description: "虚构现象乙", location: "虚构位置乙" };
const report: Defect = {
  stationId: "example",
  id: "example-report-a",
  deviceId: "example-device",
  deviceName: "虚构设备",
  deviceType: "虚构类型",
  categoryId: "example-category",
  categoryName: "虚构类别",
  level: "general",
  status: "reported",
  lostKwh: 0,
  shutdown: false,
  result: "",
  version: 2,
  discoveredAt: "2026-03-04T07:00:00+08:00",
  reportedAt: "2026-03-04T07:20:00+08:00",
  ...after,
};
const original: OrderDetail = {
  ...report,
  history: [
    {
      action: "report",
      status: "reported",
      version: 1,
      at: report.reportedAt,
      role: "operator",
      note: before.description,
      discoveredAt: report.discoveredAt,
    },
    {
      action: "correct",
      status: "reported",
      version: 2,
      at: "2026-03-04T07:25:00+08:00",
      role: "operator",
      note: "虚构订正",
      correction: { before, after },
    },
  ],
};
const mark = {
  version: 3,
  previousVersion: 2,
  at: "2026-03-04T07:30:00+08:00",
  role: "operator",
  reason: "虚构误报说明",
} as const;
const saved: OrderDetail = {
  ...report,
  version: 3,
  withdrawal: mark,
  history: [
    ...original.history,
    {
      action: "withdraw",
      status: "reported",
      version: 3,
      at: mark.at,
      role: mark.role,
      note: mark.reason,
      before: report,
    },
  ],
};

test("虚构误报工具栏取唯一勾选单，行末分别标明本行完整编号", () => {
  const second = { ...report, id: "example-report-b" };
  const records = [report, second];
  const selected = singleSelection(records, new Set([second.id]));
  const controls = { ids: new Set(records.map((item) => item.id)), open: () => undefined };
  const toolbar = renderToStaticMarkup(createElement(WithdrawalAction, { item: selected, controls }));
  assert.ok(toolbar.includes(`撤回误报 · 保留原单和履历 · #${second.id}`));
  assert.doesNotMatch(toolbar, /disabled=/);
  const list = renderToStaticMarkup(
    createElement(WorkTable, {
      records,
      stationName: "虚构站",
      role: "operator",
      review: false,
      readOnly: false,
      withdrawals: controls,
      open: () => undefined,
    }),
  );
  const rows = list.split("<tbody>")[1].split("</tr>");
  for (const [i, item] of records.entries()) {
    assert.ok(rows[i].includes(`aria-label="更多操作 · 工单 ${item.id}"`));
    const menu = renderCommands(createElement(WithdrawalAction, { item, controls, menu: true }));
    assert.ok(menu.includes(`aria-label="撤回误报 工单 ${item.id}"`));
    assert.ok(menu.includes(`aria-description="保留原单和履历 · #${item.id}"`));
    assert.doesNotMatch(menu, /aria-disabled="true"/);
  }
});

test("虚构误报按当前原值和同号前版核对撤回回执", () => {
  assert.ok(matchesWithdrawalTarget(report, original));
  assert.ok(confirmedWithdrawal(original, mark.reason, saved));
});

test("虚构已撤回原单和站内记录均可只读查看首报、订正和撤回履历", () => {
  assert.equal(runningPeriod(saved), null);
  const detail = renderToStaticMarkup(createElement(WithdrawnRecord, { item: saved }));
  const record = renderToStaticMarkup(createElement(RecordBody, { record: saved }));
  assert.equal(record, detail);
  for (const value of [
    "误报已撤回",
    report.id,
    "0 kWh",
    "设备报缺",
    before.description,
    after.description,
    before.location,
    after.location,
    "虚构订正",
    "撤回误报",
    mark.reason,
    "2026-03-04 07:30:00",
  ]) {
    assert.ok(detail.includes(value));
  }
  assert.doesNotMatch(detail, /待消缺|消缺中|本机估算|<button/);
});
