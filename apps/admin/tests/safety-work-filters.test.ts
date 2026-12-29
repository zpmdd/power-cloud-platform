import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { emptyHazardFilters } from "../src/app/dashboard/safety/_components/hazard-ledger";
import { RecordTools, Status, WorkColumns } from "../src/app/dashboard/safety/_components/records";
import type { Hazard, Inspection } from "../src/app/dashboard/safety/_components/safety";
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

test("虚构检查与隐患的短状态和日期完整显示，完成时间可在日期后换行", () => {
  const common = { stationId: "fictional", project: "虚构项目", version: 1, history: [], archivedAt: null };
  const inspection: Inspection = {
    ...common,
    id: "fictional-check",
    status: "executed",
    plannedDate: "2032-04-01",
    checkedDate: "2032-04-02",
    unit: "虚构单位",
    content: "虚构检查",
    result: "虚构结果",
  };
  const hazard: Hazard = {
    ...common,
    id: "fictional-hazard",
    status: "registered",
    inspectionId: inspection.id,
    foundDate: "2032-04-02",
    dueDate: "2032-04-05",
    location: "虚构位置",
    description: "虚构隐患",
    owner: "虚构责任人",
    rectification: "",
  };
  for (const [row, label, date] of [
    [inspection, "已检查", "计划 2032-04-01"],
    [hazard, "待整改", "期限 2032-04-05"],
  ] as const) {
    const status = renderToStaticMarkup(createElement(Status, { row }));
    assert.match(status, new RegExp(`whitespace-nowrap[^>]*>${label}</span>`));
    const cells = renderToStaticMarkup(createElement(WorkColumns, { row }));
    assert.match(cells, new RegExp(`<td class="whitespace-nowrap">2032-04-02<div[^>]*>${date}</div></td>`));
  }
  const submitted: Hazard = {
    ...hazard,
    status: "submitted",
    rectification: "虚构整改",
    completedAt: "2032-04-04T09:30:00+08:00",
  };
  const cells = renderToStaticMarkup(createElement(WorkColumns, { row: submitted }));
  assert.ok(
    cells.includes('<span class="whitespace-nowrap">2032-04-04</span> <span class="whitespace-nowrap">09:30:00</span>'),
  );
});
