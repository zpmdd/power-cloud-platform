import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ImportPreview, importHistoryEntry } from "../src/app/dashboard/equipment/imports";
import { resumeTaskFocus } from "../src/app/dashboard/tasks/_components/task-focus";
import assert from "node:assert/strict";
import test from "node:test";

test("工器具和事件预检均提供可聚焦的通过统计和原行", () => {
  const base = { line: 2, project: "虚构项目部", errors: [] };
  const rows = {
    tools: { ...base, code: "DEMO-A", name: "虚构工器具" },
    events: { ...base, description: "虚构事件", occurredAt: "2026-11-01 10:00" },
  };
  for (const kind of ["tools", "events"] as const) {
    const report = { total: 1, valid: 1, invalid: 0, duplicates: 0, version: "demo", rows: [rows[kind]] };
    const html = renderToStaticMarkup(createElement(ImportPreview, { kind, report }));
    assert.match(html, /<p(?=[^>]*role="status")(?=[^>]*tabindex="-1")[^>]*>共 1 条 · 通过 1 条 · 错误 0 条/i);
    assert.match(html, kind === "tools" ? /重号 0 条.*虚构工器具/ : /重复 0 条.*虚构事件/);
  }
});

test("虚构预检完成时承接空闲焦点，保留用户选中的样表规则", () => {
  const body = {};
  const doc = { body, activeElement: body };
  const summary = {
    isConnected: true,
    ownerDocument: doc,
    closest: () => null,
    focus() {
      doc.activeElement = this;
    },
  } as unknown as HTMLParagraphElement;
  resumeTaskFocus(summary);
  assert.equal(doc.activeElement, summary);
  const rules = { label: "样表格式与去重规则" };
  doc.activeElement = rules;
  resumeTaskFocus(summary);
  assert.equal(doc.activeElement, rules);
});

test("虚构批次转当前详情，退出时按原入口回焦且不滚动", () => {
  const body = {};
  const heading = {};
  const doc = { body, activeElement: heading };
  for (const label of ["导入记录", "事件导入记录", "导入 CSV", "导入事件 CSV"]) {
    const button = {
      label,
      isConnected: true,
      ownerDocument: doc,
      closest: () => null,
      focus(options: FocusOptions) {
        assert.equal(options.preventScroll, true);
        doc.activeElement = this;
      },
    } as unknown as HTMLButtonElement;
    const entry = importHistoryEntry(label.endsWith("CSV") ? "demo-batch" : "", button);
    doc.activeElement = heading;
    entry.onCloseAutoFocus(new Event("closeAutoFocus", { cancelable: true }));
    assert.equal(doc.activeElement, heading);
    doc.activeElement = body;
    const close = new Event("closeAutoFocus", { cancelable: true });
    entry.onCloseAutoFocus(close);
    assert.equal(close.defaultPrevented, true);
    assert.equal(doc.activeElement, button);
  }
});
