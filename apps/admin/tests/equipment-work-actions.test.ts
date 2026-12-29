import { createElement, type ReactElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RecordAction, RecordCell } from "../src/app/dashboard/equipment/record-table";
import { EventStatus } from "../src/app/dashboard/equipment/status";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构工器具编号为短号预留宽度，长号可折行并保留全文", () => {
  for (const value of ["DEMO-01", `DEMO-${"ABC123".repeat(5)}`]) {
    const html = renderToStaticMarkup(createElement(RecordCell, { name: "编号", value }));
    assert.match(html, /min-w-\[7em\]/);
    assert.match(html, /wrap-anywhere whitespace-pre-wrap/);
    assert.ok(html.includes(`title="${value}">${value}</div>`));
  }
});

test("虚构事件与工器具清单保留完整日期和短状态，描述可换行", () => {
  const cell = (name: string, value: string | ReactElement) =>
    renderToStaticMarkup(createElement(RecordCell, { name, value }));
  const stamp = "2026-09-17 16:20:00";
  for (const name of ["发生时间", "发现时间", "完成时间"]) {
    assert.match(cell(name, stamp), /class="whitespace-pre">2026-09-17\n16:20:00<\/span>/);
  }
  assert.match(cell("发现时间", "未知"), />未知<\/span>/);
  assert.match(cell("完成时间", ""), />—<\/span>/);
  assert.match(
    cell("状态", createElement(EventStatus, { status: "submitted" })),
    /<td class="whitespace-nowrap">.*待评估/,
  );
  for (const name of ["最后一次校验日期", "下次校验日期"]) {
    assert.match(cell(name, "2026-09-17"), /<td class="whitespace-nowrap">2026-09-17<\/td>/);
  }
  assert.match(cell("台账状态", "在库"), /<td class="whitespace-nowrap">在库<\/td>/);
  assert.match(cell("事件描述", "虚构事件说明"), /wrap-anywhere.*>虚构事件说明<\/div>/);
});

test("虚构工器具行内查看和事件修改保留编号和文字入口", () => {
  const props = { kind: "tools" as const, label: "DEMO-A" };
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(RecordAction, { ...props, title: "查看" }, "查看"),
      createElement(RecordAction, { kind: "events", label: "DEMO-B", title: "修改" }, "修改"),
    ),
  );
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 2);
  assert.match(buttons[0], /data-slot="tooltip-trigger"/);
  assert.match(buttons[0], /aria-label="查看 DEMO-A"/);
  assert.doesNotMatch(buttons[0], /\stitle=/);
  assert.match(buttons[1], /aria-label="修改 DEMO-B"/);
  assert.match(buttons[1], /title="修改"/);
  assert.match(html, />查看<\/button>.*>修改<\/button>/);
  assert.doesNotMatch(html, /<svg/);
});
