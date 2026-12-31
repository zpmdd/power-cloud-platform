import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { ClassNode } from "../src/app/dashboard/assets/class-catalog";
import { ClassSummary } from "../src/app/dashboard/assets/class-editor";
import assert from "node:assert/strict";
import test from "node:test";

const parentName = "虚构通用分类";
const original: ClassNode = {
  stationId: "demo",
  id: "demo-MC-group",
  parentId: "demo-MC-root",
  type: "虚构设备",
  name: "虚构原分组",
  version: 2,
  catalogVersion: 3,
  custom: true,
};
const review = { name: "虚构展示分组", reason: "按虚构用途分组" };

test("虚构分组改名只读展示上级、编号与原版本，核对时补充新名称和影响", () => {
  const props = { id: "summary", parentName, original };
  const before = renderToStaticMarkup(createElement(ClassSummary, props));
  assert.match(before, /上级通用分类.*虚构通用分类.*分组编号.*demo-MC-group.*V2.*原名称.*虚构原分组/);
  assert.doesNotMatch(before, /新名称|变更原因|生效范围|<select|<button/);
  const html = renderToStaticMarkup(createElement(ClassSummary, { ...props, review }));
  for (const value of [parentName, original.name, original.id, review.name, review.reason]) {
    assert.equal(html.split(value).length, 2);
  }
  assert.match(html, /V2.*新名称.*变更原因.*生效范围.*清单与统计将使用新名称.*编号、已绑定设备和绑定版本不变/);
});

test("虚构新增分组核对只列所选上级、名称、原因及空组影响", () => {
  const html = renderToStaticMarkup(createElement(ClassSummary, { id: "summary", parentName, review }));
  assert.match(html, /虚构通用分类.*分组名称.*虚构展示分组.*变更原因.*按虚构用途分组.*生效范围/);
  assert.match(html, /新组没有设备，需另行绑定。现有设备归属不变/);
  assert.doesNotMatch(html, /原名称|分组编号|<select|<input|<textarea|<button/);
});
