import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RegisterMoreActions } from "../src/app/dashboard/devices/register-more";
import assert from "node:assert/strict";
import test from "node:test";

const actions = { pending: false, view: () => undefined, history: () => undefined };

test("虚构同名档案单选时展示所选行的来源和完整编号", () => {
  for (const source of ["connected", "manual"] as const) {
    const one = { source, name: "虚构设备甲", id: `sample-${source}` };
    const html = renderToStaticMarkup(createElement(RegisterMoreActions, { ...actions, count: 1, one }));
    const label = source === "connected" ? "已接入设备" : "手工台账";
    assert.ok(html.includes(`${label} · ${one.name} · ${one.id}`));
    assert.match(html, /查看所选详情/);
    assert.match(html, /查看本站导入记录/);
    assert.equal(html.match(/aria-haspopup="dialog"/g)?.length, 1);
    const work = renderToStaticMarkup(createElement(RegisterMoreActions, { ...actions, count: 1, one, dialog: true }));
    assert.equal(work.match(/aria-haspopup="dialog"/g)?.length, 2);
    assert.doesNotMatch(html, / disabled=/);
  }
});

test("虚构清单未选或多选时只启用本站导入记录，并提示如何查看单行", () => {
  for (const count of [0, 2]) {
    const html = renderToStaticMarkup(createElement(RegisterMoreActions, { ...actions, count }));
    assert.match(html, count ? /本页已勾选 2 行，请只保留一行/ : /请在本页勾选一行/);
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    assert.equal(buttons.length, 2);
    assert.match(buttons[0], / disabled=/);
    assert.doesNotMatch(buttons[1], / disabled=/);
    assert.match(html, /不受勾选和筛选影响/);
  }
});
