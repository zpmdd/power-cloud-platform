import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { CatalogTools } from "../src/app/dashboard/standards/catalog-tools";
import assert from "node:assert/strict";
import test from "node:test";

const filters = {
  count: 2,
  onOpenChange: () => assert.fail(),
  filtered: true,
  pending: true,
  children: createElement("form", null, createElement("input", { type: "search", defaultValue: "虚构标准乙" })),
};

test("巡检标准收起后保留待查输入和生效提示，展开与刷新按钮均在筛选区外", () => {
  const html = renderToStaticMarkup(
    createElement(CatalogTools, { ...filters, open: false, refresh: () => assert.fail() }),
  );
  const id = html.match(/aria-controls="([^"]+)"/)?.[1];
  assert.ok(id);
  const [tools, fields] = html.split(`<div id="${id}" hidden=""`);
  assert.match(tools, /aria-expanded="false".*展开巡检标准筛选/);
  assert.match(tools, /aria-label="刷新巡检标准"/);
  assert.doesNotMatch(tools, / disabled=/);
  assert.match(tools, /已筛选.*关键字待查询/);
  assert.match(fields, /value="虚构标准乙"/);
});

test("巡检标准展开时显示筛选区，处理配置期间禁用刷新", () => {
  const html = renderToStaticMarkup(createElement(CatalogTools, { ...filters, open: true }));
  assert.match(html, /aria-expanded="true".*收起巡检标准筛选/);
  assert.match(html, /aria-label="刷新巡检标准"[^>]* disabled=/);
  assert.match(html, /<div id="[^"]+"><form>.*虚构标准乙/);
  assert.doesNotMatch(html, /已筛选|关键字待查询/);
});
