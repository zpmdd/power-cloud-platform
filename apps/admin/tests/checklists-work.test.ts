import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ItemList } from "../src/app/dashboard/checklists/catalog";
import { historySearch, ReportList } from "../src/app/dashboard/checklists/history";
import assert from "node:assert/strict";
import test from "node:test";

const actions = { refresh: () => undefined };
const catalog = { ...actions, hasCategory: true, onHistory: () => undefined, setEdit: () => undefined };
const monthly = {
  ...actions,
  scoped: false,
  emptyDraftStage: false,
  start: { month: "2027-03", open: () => undefined },
  pending: false,
  open: () => undefined,
};

test("维护表按显示顺序编号，检查类别、项目及启用状态分列", () => {
  const items = ["示例目录", "示例附件"].map((name, index) => ({
    id: String(index + 1),
    name,
    categoryId: "sample",
    category: "示例归档（虚构）",
    version: 1,
    enabled: true,
    available: true,
    categoryEnabled: true,
  }));
  const html = renderToStaticMarkup(createElement(ItemList, { ...catalog, items }));
  assert.match(html, /<th>序号<\/th><th>检查类别<\/th><th>检查项目<\/th><th>状态<\/th>/);
  assert.match(html, /1<\/label>.*示例归档（虚构）<\/td>.*示例目录.*已启用.*2<\/label>.*示例附件/);
  assert.match(html, /编辑 示例附件/);
});

test("按项目部、年月和关键字组合查询，显示草稿选择和原月详情入口", () => {
  const project = "示例项目部（虚构）";
  const month = "2027-02";
  const filters = historySearch({ status: "draft", itemId: "sample" }, { project, month, q: " 附件 " });
  assert.deepEqual(filters, { status: "draft", itemId: "sample", project, month, q: "附件" });
  const reports = [
    {
      id: "draft",
      stationId: "sample",
      project,
      month,
      status: "draft" as const,
      templateVersion: 2,
      version: 1,
      total: 2,
      filled: 1,
      issues: 0,
      updatedAt: "2027-02-05T10:00:00+08:00",
      matched: { total: 1, filled: 1, ok: 1, issues: 0, unfilled: 0, completionRate: 100 },
    },
  ];
  const html = renderToStaticMarkup(
    createElement(ReportList, { ...monthly, start: { month, reason: "已有草稿" }, scoped: true, reports }),
  );
  assert.match(html, /全选当前列表的草稿.*<th>项目部<\/th><th>年月<\/th><th>填报状态<\/th>/);
  assert.match(html, /选择 示例项目部（虚构） 2027-02 月检.*2027-02 填报详情/);
});

test("初始空目录和空月保留各自表头和暂无数据提示", () => {
  const items = renderToStaticMarkup(createElement(ItemList, { ...catalog, items: [] }));
  const reports = renderToStaticMarkup(createElement(ReportList, { ...monthly, reports: [] }));
  assert.match(items, /检查类别.*检查项目.*操作.*暂无数据/);
  assert.match(reports, /新增 2027-03 月检.*项目部.*年月.*填报状态.*操作.*暂无数据/);
});
