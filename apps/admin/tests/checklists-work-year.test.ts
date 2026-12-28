import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { HistoryPanel, historyExport, historySearch, matchesHistory } from "../src/app/dashboard/checklists/history";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "sample";
const project = "示例项目部（虚构）";
const snapshot = "a".repeat(64);

test("从月份切换到全年并切回月份，查询与导出保留已选项目和关键词", () => {
  const fields = { project, q: "示例" };
  const base = { ...fields, itemId: "example", status: "submitted", reviewStatus: "confirmed" };
  const annual = historySearch({ ...base, month: "2027-02" }, { ...fields, year: "2028" });
  assert.deepEqual(annual, { ...base, year: "2028" });
  const query = new URLSearchParams(annual).toString();
  assert.deepEqual(historyExport(stationId, query, snapshot), {
    path: `/stations/sample/checklists/export?${query}&snapshot=${snapshot}`,
    filename: "sample-checklists-2028.csv",
  });
  const monthly = historySearch(annual, { ...fields, month: "2028-03" });
  assert.deepEqual(monthly, { ...base, month: "2028-03" });
  assert.equal(
    historyExport(stationId, new URLSearchParams(monthly).toString(), snapshot).filename,
    "sample-checklists-2028-03.csv",
  );
  const all = historySearch(monthly, fields);
  assert.equal(all.month, undefined);
  assert.equal(all.year, undefined);
  assert.equal(historyExport(stationId, "", snapshot).filename, "sample-checklists.csv");
});

test("整年按所属月回读两张已复核月报，汇总关联各自的原单号和月份", () => {
  const months = ["2028-01", "2028-12"];
  const options = {
    projects: [project],
    months,
    categories: [],
    items: [],
    reviewStatuses: ["pending", "returned", "confirmed"],
  };
  const matched = { total: 1, filled: 1, ok: 1, issues: 0, unfilled: 0, completionRate: 100 };
  const reports = months.map((month) => ({
    stationId,
    project,
    id: `sample-${month}`,
    month,
    status: "submitted" as const,
    review: { version: 1, status: "confirmed" as const, sourceDigest: snapshot },
    version: 1,
    templateVersion: 1,
    updatedAt: "2029-01-02T10:00:00+08:00",
    ...matched,
    matched,
  }));
  const totals = { ...matched, total: 2, filled: 2, ok: 2 };
  const group = {
    ...totals,
    categoryId: "sample",
    category: "示例类别（虚构）",
    reports: reports.map(({ id, month }) => ({ id, month })),
  };
  const summary = { ...totals, reportCount: 2, categories: [group] };
  assert.ok(
    matchesHistory({ stationId, options, reports, summary }, stationId, {
      project,
      year: "2028",
      reviewStatus: "confirmed",
    }),
  );
});

test("切换到按年输入时提示年份和已选范围，保留原搜索与重置入口", () => {
  const idle = () => undefined;
  const html = renderToStaticMarkup(
    createElement(HistoryPanel, {
      history: {
        data: { stationId, reports: [], options: { projects: [project], months: [], items: [], categories: [] } },
        filters: { status: "draft", month: "2028-03" },
        setFilters: idle,
        query: "status=draft&month=2028-03",
        error: undefined,
        replace: idle,
        reload: idle,
        target: (reportId) => ({ reportId }),
      },
      listFirst: true,
      open: idle,
      refresh: idle,
      yearInput: { value: "", change: idle },
    }),
  );
  assert.match(html, /年月筛选方式.*按年（补充）/);
  assert.match(html, /aria-label="记录年份".*placeholder="请选择年份"/);
  assert.match(html, /搜索.*重置.*2028-03.*请先搜索再导出/);
});

test("按年查询月检得到空表时，项目部控件仍显示所选原名并保留查询原值", () => {
  const idle = () => undefined;
  const year = "2025";
  const filters = historySearch({ status: "draft" }, { project, year });
  assert.equal(filters.project, project);
  assert.equal(filters.year, year);
  const html = renderToStaticMarkup(
    createElement(HistoryPanel, {
      history: {
        data: { stationId, reports: [], options: { projects: [], months: [], items: [], categories: [] } },
        filters,
        setFilters: idle,
        query: new URLSearchParams({ status: "draft", project, year }).toString(),
        error: undefined,
        replace: idle,
        reload: idle,
        target: (reportId) => ({ reportId }),
      },
      listFirst: true,
      open: idle,
      refresh: idle,
      yearInput: { value: year, change: idle },
    }),
  );
  const trigger = html.match(/<button[^>]*aria-label="项目部"[^>]*>.*?<\/button>/)?.[0];
  assert.ok(trigger?.includes(`title="${project}"`));
  assert.ok(trigger?.includes(`>${project}</span>`));
  assert.match(html, /填报记录 0 份.*暂无数据/);
  assert.doesNotMatch(html, /新输入尚未应用/);
});
