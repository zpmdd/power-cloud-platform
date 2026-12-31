import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ItemList, ItemStatusButton } from "../src/app/dashboard/checklists/catalog";
import assert from "node:assert/strict";
import test from "node:test";

const idle = () => undefined;
const items = ["虚构甲类", "虚构乙类"].map((category, index) => ({
  id: `item-${index}`,
  name: "虚构标牌检查",
  categoryId: `group-${index}`,
  category,
  version: index + 1,
  enabled: true,
  categoryEnabled: true,
  available: true,
}));

test("检查项目维护初始未选行，停用按钮在修改之后且保留每行历史", () => {
  const html = renderToStaticMarkup(
    createElement(ItemList, { items, hasCategory: true, setEdit: idle, refresh: idle, onHistory: idle }),
  );
  const [toolbar, rows] = html.split("<table");
  assert.match(toolbar, /新增.*修改.*停用所选检查项目/);
  assert.match(toolbar.match(/<button[^>]*停用所选检查项目[^>]*>/)?.[0] ?? "", /disabled=""/);
  for (const item of items) {
    assert.ok(rows.includes(`查看项目 ${item.category} · ${item.name} 的历史填报`));
    assert.ok(rows.includes(`更多操作 · ${item.category} · ${item.name}`));
  }
  assert.equal(rows.match(/aria-haspopup="menu"/g)?.length, items.length);
  assert.doesNotMatch(rows, /<svg/);
});

test("同名检查项目按所选项和行内项分别显示所属类别及版本", () => {
  const toolbar = renderToStaticMarkup(createElement(ItemStatusButton, { selected: items[1], setEdit: idle }));
  const row = renderToStaticMarkup(createElement(ItemStatusButton, { row: items[0], setEdit: idle }));
  assert.match(toolbar, /title="停用 虚构乙类 · 虚构标牌检查 · V2"/);
  assert.match(toolbar, /aria-haspopup="dialog"/);
  assert.doesNotMatch(toolbar, /disabled=""/);
  assert.match(row, /title="停用 虚构甲类 · 虚构标牌检查 · V1"/);
});

test("虚构检查项目启停核对分别保留本行更多或表头停用按钮", () => {
  const stopped = { ...items[0], enabled: false, available: false };
  const targets: unknown[] = [];
  const setEdit = (edit: unknown) => targets.push(edit);
  const stop = { name: "虚构停用行更多" } as HTMLButtonElement;
  const enable = { name: "虚构启用行更多" } as HTMLButtonElement;
  const toolbar = { name: "虚构表头停用" } as HTMLButtonElement;
  ItemStatusButton({ row: items[1], setEdit }).props.choose(stop);
  ItemStatusButton({ row: stopped, setEdit }).props.choose(enable);
  ItemStatusButton({ selected: items[1], setEdit }).props.choose(toolbar);
  assert.deepEqual(targets, [
    { kind: "items", entry: items[1], toggle: true, trigger: stop },
    { kind: "items", entry: stopped, toggle: true, trigger: enable },
    { kind: "items", entry: items[1], toggle: true, trigger: toolbar },
  ]);
});
