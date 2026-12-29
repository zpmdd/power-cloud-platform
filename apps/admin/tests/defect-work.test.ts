import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { defectTab, defectWorkQuery } from "../src/app/dashboard/defects/defect-work";
import type { Defect } from "../src/app/dashboard/defects/defects";
import { WorkSummary } from "../src/app/dashboard/defects/work-summary";
import { CorrectionAction, WithdrawalAction, WorkTable } from "../src/app/dashboard/defects/work-table";
import { renderCommands } from "./defect-menu";
import assert from "node:assert/strict";
import test from "node:test";

const stationName = "虚构  示范站 · S1";
const item: Defect = {
  stationId: "S1",
  id: "DEMO-01",
  deviceId: "D1",
  deviceName: "虚构设备甲",
  deviceType: "逆变器",
  categoryId: "C1",
  categoryName: "虚构类别",
  description: "虚构示例记录",
  location: "虚构位置甲",
  level: "general",
  status: "submitted",
  shutdown: false,
  lostKwh: 3,
  result: "虚构结果",
  version: 3,
  discoveredAt: "2026-01-10T08:00:00+08:00",
  reportedAt: "2026-01-10T08:20:00+08:00",
  recoveredAt: "2026-01-10T09:30:00+08:00",
  recoverySeconds: 5400,
};
function table(records: Defect[], review: boolean) {
  return renderToStaticMarkup(
    createElement(WorkTable, {
      records,
      review,
      stationName,
      role: "reviewer",
      readOnly: false,
      open: () => assert.fail("仅渲染"),
    }),
  );
}

test("工单工具栏与本行菜单保留未提供订正和撤回范围的禁用原因", () => {
  const toolbar = renderToStaticMarkup(createElement(CorrectionAction, {}));
  assert.match(toolbar, /<button[^>]+ disabled=""/);
  assert.match(toolbar, /title="修改 · 当前清单未提供可订正范围"/);
  const edit = renderCommands(createElement(CorrectionAction, { item, menu: true }));
  const withdraw = renderCommands(createElement(WithdrawalAction, { item, menu: true }));
  for (const html of [edit, withdraw]) {
    assert.match(html, /role="menuitem"/);
    assert.match(html, /aria-disabled="true"/);
    assert.doesNotMatch(html, /<svg/);
  }
  assert.match(edit, /当前清单未提供可订正范围<\/span>/);
  assert.match(withdraw, /当前清单未提供可撤回范围<\/span>/);
});

test("虚构缺陷普通查看回清单后可切回原单，显式关闭清除详情", () => {
  const target = { item, process: false };
  const opened = defectTab("defects", "detail", target);
  const list = defectTab("defects", "work", opened.detail);
  assert.equal(list.tab, "work");
  assert.equal(list.detail, target);
  const returned = defectTab("defects", "detail", list.detail);
  assert.equal(returned.tab, "detail");
  assert.equal(returned.detail?.item, item);
  assert.deepEqual(defectTab("defects", "work", null), { tab: "work", detail: null });
});

test("虚构缺陷普通查看只保留一个带完整编号的按钮，不叠加原生查看提示", () => {
  const html = table([item], false);
  const buttons = html.match(/<button\b[^>]*aria-label="查看工单 DEMO-01"[^>]*>/g) ?? [];
  assert.equal(buttons.length, 1);
  assert.doesNotMatch(buttons[0], /\s(?:disabled|title)=/);
});

test("普通缺陷列表的虚构工单保留一个可用的处理按钮，不叠加原生处理提示", () => {
  const html = table([item], false);
  const buttons = html.match(/<button\b[^>]*aria-label="处理工单 DEMO-01"[^>]*>/g) ?? [];
  assert.equal(buttons.length, 1);
  assert.doesNotMatch(buttons[0], /\s(?:disabled|title)=/);
  assert.doesNotMatch(html, /title="处理"/);
  assert.match(html, />查看<\/button>.*>处理<\/button>/);
  assert.doesNotMatch(html.split("<tbody>")[1].split("</tbody>")[0], /<svg/);
});

test("管理查询按设备、状态、关键字和发现日期取交集，消缺审核只查待审核单的描述", () => {
  const filters = {
    keyword: " 虚构示例 ",
    deviceType: "逆变器",
    status: "submitted",
    discoveredFrom: "2026-01-10",
    discoveredTo: "2026-01-11",
  };
  const params = (review: boolean) => Object.fromEntries(new URLSearchParams(defectWorkQuery(review, filters)));
  assert.deepEqual(params(false), { ...filters, keyword: "虚构示例" });
  assert.deepEqual(params(true), { status: "submitted", description: "虚构示例" });
});

test("虚构工单列表按页展示，详情按所选工单分列站名、位置、处置时间和处理进展", () => {
  const rows = Array.from({ length: 11 }, (_, i) => ({ ...item, id: `DEMO-${i + 1}` }));
  const html = table(rows, false);
  assert.equal(html.match(/aria-label="选择工单 /g)?.length, 10);
  assert.match(html, /故障时长（h）[\s\S]+1\.5/);
  assert.equal(html.split(`>${stationName}</td>`).length - 1, 10);
  assert.ok(!html.includes(`title="${stationName}"`));
  assert.match(html, /查看工单 DEMO-1"/);
  const summary = renderToStaticMarkup(
    createElement(WorkSummary, {
      stationName,
      item,
      history: [
        {
          version: 2,
          status: "reported",
          action: "progress",
          role: "operator",
          at: "2026-01-10T09:00:00+08:00",
          note: "虚构进展",
        },
      ],
    }),
  );
  for (const field of [
    stationName,
    item.location,
    item.description,
    "虚构进展",
    "2026-01-10 09:00:00",
    "2026-01-10 09:30:00",
    "待审核",
  ])
    assert.ok(summary.includes(field));
});

test("消缺审核沿用相同表头展示待审记录和空列表", () => {
  const empty = table([], true);
  assert.match(empty, /全选本页.*电站名称.*缺陷描述.*审核类型.*操作.*本站暂无待审核工单/);
  const submitted = table([item], true);
  assert.ok(submitted.includes(`title="${stationName}"`));
  assert.match(submitted, /虚构示例记录.*未提供.*查看工单 DEMO-01/);
});
