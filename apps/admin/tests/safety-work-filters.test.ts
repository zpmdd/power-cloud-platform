import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { emptyHazardFilters } from "../src/app/dashboard/safety/_components/hazard-ledger";
import { RecordTools } from "../src/app/dashboard/safety/_components/records";
import assert from "node:assert/strict";
import test from "node:test";

test("隐患主条件与已展开的虚构附加条件同属放大镜控制的表单", () => {
  const filters = { ...emptyHazardFilters, location: "虚构位置", owner: "虚构责任人", foundFrom: "2032-04-01" };
  const tools = {
    label: "隐患排查治理",
    summary: "虚构台账",
    children: createElement("input", { type: "search", defaultValue: "虚构内容" }),
    extra: { filters, owners: [filters.owner], change: () => undefined },
    filtering: true,
    reset: () => undefined,
  };
  const html = renderToStaticMarkup(createElement(RecordTools, tools));
  const form = html.match(/<form id="([^"]+)"[^>]*>([\s\S]*?)<\/form>/);
  assert.ok(form);
  assert.ok(html.includes(`aria-controls="${form[1]}"`));
  assert.match(html, /aria-label="收起隐患排查治理筛选"/);
  assert.match(form[2], /value="虚构内容"/);
  assert.match(form[2], /id="hazard-conditions"/);
  assert.match(form[2], /value="虚构位置"/);
  assert.match(form[2], /title="「虚构责任人」"/);
  assert.match(form[2], /value="2032-04-01"/);
  assert.match(form[2], /<button(?=[^>]*type="button")[^>]*aria-label="日期筛选口径"/);
  assert.doesNotMatch(form[2], /含起止日/);
});
