import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ItemList } from "../src/app/dashboard/checklists/catalog";
import { HistoryPanel, ReportList } from "../src/app/dashboard/checklists/history";
import assert from "node:assert/strict";
import test from "node:test";

const idle = () => undefined;
const collapsed = { open: false, applied: true, pending: true, onOpenChange: idle };

test("检查项目收起筛选后同时提示已应用和待查条件，展开按钮紧邻刷新", () => {
  const html = renderToStaticMarkup(
    createElement(ItemList, {
      items: [],
      hasCategory: true,
      onHistory: idle,
      refresh: idle,
      panel: { ...collapsed, controls: "items", label: "检查项目" },
    }),
  );
  assert.match(html, /已筛选 · 有待查条件/);
  assert.match(html, /aria-controls="items" aria-expanded="false"/);
  assert.match(html, /展开检查项目筛选.*刷新检查项目和类别/);
});

test("月检列表收起已应用条件时仍有展开和刷新入口", () => {
  const html = renderToStaticMarkup(
    createElement(ReportList, {
      reports: [],
      scoped: false,
      emptyDraftStage: false,
      pending: false,
      open: idle,
      refresh: idle,
      panel: { ...collapsed, pending: false, controls: "reports", label: "月检列表" },
    }),
  );
  assert.match(html, /已筛选<\/span>/);
  assert.match(html, /aria-controls="reports" aria-expanded="false"/);
  assert.match(html, /展开月检列表筛选.*刷新月检列表/);
});

test("月检列表的独立筛选按钮指向查询区，年月提示与按月输入关联", () => {
  const html = renderToStaticMarkup(
    createElement(HistoryPanel, {
      history: {
        data: {
          stationId: "sample",
          reports: [],
          options: { projects: ["示例项目部（虚构）"], months: [], items: [], categories: [] },
        },
        filters: { status: "draft" },
        setFilters: idle,
        query: "status=draft",
        error: undefined,
        replace: idle,
        reload: idle,
        target: (reportId) => ({ reportId }),
      },
      listFirst: true,
      open: idle,
      refresh: idle,
    }),
  );
  const id = html.match(/aria-controls="([^"]+)" aria-expanded="true" title="收起月检列表筛选"/)?.[1];
  assert.ok(id && html.includes(`<div id="${id}"`));
  assert.match(html, /搜索.*重置.*<\/form>.*收起月检列表筛选/);
  assert.match(html, /type="month"/);
  assert.ok(html.includes(`aria-describedby="${id}-month-hint"`));
  assert.ok(html.includes(`id="${id}-month-hint"`));
  assert.match(html, /请选择年份和月份（YYYY-MM）/);
});
