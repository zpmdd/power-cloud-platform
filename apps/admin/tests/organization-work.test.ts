import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { useDirectoryColumns, useDirectorySelection } from "../src/app/dashboard/organization/directory-tools";
import assert from "node:assert/strict";
import test from "node:test";

const rows = [
  { id: "DEMO-A", name: "虚构目录项" },
  { id: "DEMO-B", name: "虚构目录项" },
];

function Directory() {
  const selection = useDirectorySelection(rows, () => undefined, false);
  return createElement(
    "table",
    null,
    createElement("thead", null, createElement("tr", null, selection.header)),
    createElement(
      "tbody",
      null,
      rows.map((item) => createElement("tr", { key: item.id }, selection.cell(item))),
    ),
  );
}

test("虚构目录显示本页全选框，同名行以编号区分", () => {
  const html = renderToStaticMarkup(createElement(Directory));
  assert.equal(html.match(/type="checkbox"/g)?.length, 3);
  assert.match(html, /选择本页全部记录/);
  for (const row of rows) assert.ok(html.includes(`选择${row.name}（${row.id}）`));
});

function Heading() {
  const columns = ["目录名称", "类别编码", "状态"];
  const { shown, picker } = useDirectoryColumns("虚构目录", columns);
  return createElement("div", null, picker, columns.filter(shown).join(" · "));
}

test("虚构目录默认显示各列和独立的列设置入口", () => {
  const html = renderToStaticMarkup(createElement(Heading));
  assert.match(html, /虚构目录表显示列/);
  assert.match(html, /目录名称 · 类别编码 · 状态/);
});
