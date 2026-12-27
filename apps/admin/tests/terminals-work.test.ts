import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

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
