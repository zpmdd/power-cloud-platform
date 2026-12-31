import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { BindingSummary, resumeBindingEntry } from "../src/app/dashboard/terminals/binding";
import type { TerminalRow } from "../src/app/dashboard/terminals/terminal";
import { TerminalStatusButton } from "../src/app/dashboard/terminals/terminal-status-button";
import assert from "node:assert/strict";
import test from "node:test";

const selected: TerminalRow = {
  id: "sample-a",
  stationId: "sample",
  code: "SAMPLE-A",
  name: "虚构终端甲",
  taskType: "inspection",
  status: "enabled",
  version: 1,
  updatedAt: "2026-01-01T00:00:00Z",
};
const actions = { blocked: false, review: () => undefined };

test("虚构终端核对标题关联当前绑定、确认后人员和操作后果", () => {
  const first = { id: "demo-a", name: "虚构人员甲" };
  const next = { id: "demo-b", name: "虚构人员乙" };
  for (const [before, after] of [
    [null, first],
    [first, next],
    [first, null],
  ] as const) {
    const row = { ...selected, boundPerson: before };
    const html = renderToStaticMarkup(createElement(BindingSummary, { row, selected: after }));
    assert.match(html, /<h3[^>]*tabindex="-1"[^>]*>虚构终端甲 · SAMPLE-A<\/h3>/i);
    const ids = html.match(/aria-describedby="([^"]+) ([^"]+)"/);
    assert.ok(ids);
    assert.ok(html.includes(`id="${ids[1]}"`));
    assert.ok(html.includes(`当前绑定　${before?.name ?? "未绑定"}`));
    assert.ok(html.includes(`确认后　${after?.name ?? "未绑定"}`));
    assert.ok(html.includes(`id="${ids[2]}"`));
    assert.match(html, /仅更新本机演示台账/);
    if (before) assert.match(html, /结束当前绑定并保留历史/);
  }
});

test("虚构台账重读后按同一终端定位更多，用户已回到筛选框时不抢焦点", () => {
  const body = {};
  const doc = { body, activeElement: body };
  function row(terminalId: string) {
    const more = {
      ownerDocument: doc,
      isConnected: true,
      closest: () => null,
      focus() {
        doc.activeElement = this;
      },
    };
    return {
      dataset: { terminalId },
      more,
      querySelector: (selector: string) => (selector === 'button[aria-haspopup="menu"]' ? more : null),
    };
  }
  const target = row(selected.id);
  const list = {
    querySelectorAll: () => [row("sample-b"), target],
  } as unknown as HTMLElement;
  resumeBindingEntry(list, selected.id);
  assert.equal(doc.activeElement, target.more);
  const filter = { label: "终端名称" };
  doc.activeElement = filter;
  resumeBindingEntry(list, selected.id);
  assert.equal(doc.activeElement, filter);
});

test("工具栏停用指向本页唯一选中的启用终端，行尾停用指向本行", () => {
  const other = { ...selected, id: "sample-b", code: "SAMPLE-B", name: "虚构终端乙" };
  const toolbar = renderToStaticMarkup(createElement(TerminalStatusButton, { ...actions, one: selected }));
  const inline = renderToStaticMarkup(createElement(TerminalStatusButton, { ...actions, row: other }));
  assert.match(toolbar, /title="停用 虚构终端甲 · SAMPLE-A"/);
  assert.match(toolbar, /停用所选终端/);
  assert.match(inline, /title="停用 虚构终端乙 · SAMPLE-B"/);
  assert.match(inline, /aria-label="SAMPLE-B 停用"/);
  for (const html of [toolbar, inline]) {
    assert.match(html, /aria-haspopup="dialog"/);
    assert.doesNotMatch(html, /disabled=|删除/);
  }
});

test("无唯一勾选或选中已停用终端时工具栏仍只显示停用，启用留在行尾", () => {
  const stopped = { ...selected, status: "disabled" as const };
  for (const one of [undefined, stopped]) {
    const html = renderToStaticMarkup(createElement(TerminalStatusButton, { ...actions, one }));
    assert.match(html, /停用所选终端/);
    assert.match(html, /disabled=""/);
    assert.doesNotMatch(html, /启用/);
  }
  const inline = renderToStaticMarkup(createElement(TerminalStatusButton, { ...actions, row: stopped }));
  assert.match(inline, /aria-label="SAMPLE-A 启用"/);
  assert.doesNotMatch(inline, /disabled=/);
});
