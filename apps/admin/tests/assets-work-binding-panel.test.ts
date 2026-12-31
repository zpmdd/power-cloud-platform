import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { BindingPreview } from "../src/app/dashboard/assets/binding-panel";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构设备核对绑定时易混分类各自带编号，保留原因和影响", () => {
  const current = { id: "demo-group-a", name: "虚构分组 甲", type: "虚构设备", parentId: "demo-root" };
  const next = { ...current, id: "demo-group-b", name: "虚构分组  甲" };
  const reason = "按虚构用途调整分类";
  const html = renderToStaticMarkup(createElement(BindingPreview, { current, next, reason, review: false }));
  assert.match(html, /<h3[^>]*tabindex="-1"[^>]*>核对绑定<\/h3>/i);
  const ids = html.match(/aria-describedby="([^"]+) ([^"]+)"/);
  assert.ok(ids);
  assert.ok(html.includes(`<dl id="${ids[1]}"`));
  assert.ok(html.includes(`<p id="${ids[2]}"`));
  assert.match(html, /原分类.*虚构分组 甲.*demo-group-a.*目标分类.*虚构分组 {2}甲.*demo-group-b/);
  for (const value of [current.name, current.id, next.name, next.id, reason]) {
    assert.equal(html.split(value).length, 2);
  }
  assert.match(html, /变更原因.*分类归属和对应统计，型号、位置和锁定状态不变/);
  assert.doesNotMatch(html, /<button|<select|<textarea/);
});
