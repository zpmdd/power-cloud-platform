import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { Timeline } from "../src/app/dashboard/defects/defect-timeline";
import { confirmedCorrection, type OrderDetail } from "../src/app/dashboard/defects/defects";
import {
  CorrectionAction,
  type OrderDialogTarget,
  singleSelection,
  WithdrawalAction,
  WorkTable,
} from "../src/app/dashboard/defects/work-table";
import { renderCommands } from "./defect-menu";
import assert from "node:assert/strict";
import test from "node:test";

const before = { description: "虚构设备告警", location: "虚构位置甲" };
const reportedAt = "2026-01-10T09:00:00+08:00";
const discoveredAt = "2026-01-10T08:50:00+08:00";
const item: OrderDetail = {
  ...before,
  stationId: "example",
  id: "example-a",
  deviceId: "example-device",
  deviceType: "虚构类型",
  deviceName: "虚构设备",
  categoryId: "example-category",
  categoryName: "虚构类别",
  level: "general",
  shutdown: false,
  lostKwh: null,
  result: "",
  status: "reported",
  version: 1,
  reportedAt,
  discoveredAt,
  history: [
    {
      version: 1,
      action: "report",
      role: "operator",
      status: "reported",
      note: before.description,
      at: reportedAt,
      discoveredAt,
    },
  ],
};

test("虚构原单的单选修改和行尾修改分别指向选中单与本行", () => {
  const other = { ...item, id: "example-b" };
  const controls = { ids: new Set([item.id, other.id]), edit: () => undefined };
  const records = [item, other];
  const selected = singleSelection(records, new Set([other.id]));
  assert.equal(selected, other);
  const toolbar = renderToStaticMarkup(createElement(CorrectionAction, { item: selected, controls }));
  const table = renderToStaticMarkup(
    createElement(WorkTable, {
      records,
      stationName: "虚构站",
      review: false,
      role: "operator",
      readOnly: false,
      corrections: controls,
      open: () => undefined,
    }),
  );
  assert.ok(toolbar.includes(`修改 · 订正缺陷描述和位置 · #${other.id}`));
  for (const row of records) {
    assert.ok(table.includes(`aria-label="更多操作 · 工单 ${row.id}"`));
    const menu = renderCommands(createElement(CorrectionAction, { item: row, controls, menu: true }));
    assert.ok(menu.includes(`aria-label="修改工单 ${row.id}"`));
    assert.ok(menu.includes(`订正缺陷描述和位置 · #${row.id}`));
    assert.doesNotMatch(menu, /aria-disabled="true"/);
  }
});

test("虚构原单修改和撤回核对记住本行更多，表头继续使用单选入口", () => {
  const selected = { ...item, id: "example-b" };
  const ids = new Set([item.id, selected.id]);
  const targets: OrderDialogTarget[] = [];
  const remember = (target: OrderDialogTarget) => targets.push(target);
  const trigger = { name: "虚构原单更多" } as HTMLButtonElement;
  const cell = {
    current: {
      querySelector(selector: string) {
        assert.equal(selector, 'button[aria-haspopup="menu"]');
        return trigger;
      },
    } as HTMLTableCellElement,
  };
  const controls = { ids, edit: remember, open: remember };
  for (const action of [CorrectionAction, WithdrawalAction]) {
    action({ item, controls, menu: true, cell }).props.onClick();
    action({ item: selected, controls }).props.onClick();
  }
  assert.deepEqual(
    targets.map((target) => target.item.id),
    [item.id, selected.id, item.id, selected.id],
  );
  assert.equal(targets[0].trigger, trigger);
  assert.equal(targets[2].trigger, trigger);
  assert.equal(targets[1].trigger, undefined);
  assert.equal(targets[3].trigger, undefined);
});

test("虚构原单的订正回执和只读履历保留首次报缺及订正前后值", () => {
  const after = { description: "虚构设备间歇告警", location: "虚构位置乙" };
  const reason = "补明虚构现象和位置";
  const saved: OrderDetail = {
    ...item,
    ...after,
    version: 2,
    history: [
      ...item.history,
      {
        version: 2,
        action: "correct",
        status: "reported",
        role: "operator",
        at: "2026-01-10T09:05:00+08:00",
        note: reason,
        correction: { before, after },
      },
    ],
  };
  assert.ok(confirmedCorrection(item, after, reason, saved));
  const html = renderToStaticMarkup(createElement(Timeline, { defectId: item.id, history: saved.history }));
  for (const text of [
    "设备报缺",
    "发现时间",
    "订正缺陷原单",
    "订正前",
    "订正后",
    reason,
    ...Object.values(before),
    ...Object.values(after),
  ]) {
    assert.ok(html.includes(text));
  }
});
