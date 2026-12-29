import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { gridPeriod, initialFilters } from "../src/app/dashboard/reports/grid-report";
import { StatisticsConditions } from "../src/app/dashboard/reports/statistics-conditions";
import assert from "node:assert/strict";
import test from "node:test";

const idle = () => undefined;
const scope = {
  owner: { value: "虚构业主甲", options: { "*": "全部业主", 虚构业主甲: "虚构业主甲" }, change: idle },
  station: { value: "*", options: { "*": "全部电站", demo: "虚构电站乙" }, change: idle },
};
const controls = {
  month: "2031-02",
  setMonth: idle,
  filters: initialFilters,
  change: idle,
  lagOnly: false,
  setLagOnly: idle,
  exportRef: idle,
  reload: idle,
};

function conditionsText(html: string) {
  // 静态渲染只核对实际挂载位置，下载内容由已加载的报表提供。
  assert.match(html, /统计<\/button><div data-statistics-export/);
  assert.equal(html.match(/data-statistics-export/g)?.length, 1);
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

test("月报按业主、电站名称、年月、负偏差、统计排列", () => {
  const html = renderToStaticMarkup(
    createElement(StatisticsConditions, {
      ...controls,
      kind: "generation-month",
      lagOnly: true,
      scope: { ...scope, station: { ...scope.station, value: "demo" } },
    }),
  );
  assert.match(conditionsText(html), /^业主 虚构业主甲 电站名称 虚构电站乙 月份 2031-02 .*负偏差.* 统计$/);
  assert.match(html, /type="checkbox"[^>]*checked/);
});

test("年报不自动选站，默认全年显示两位月号与四位年度", () => {
  const html = renderToStaticMarkup(
    createElement(StatisticsConditions, {
      ...controls,
      kind: "generation-year",
      scope,
    }),
  );
  assert.equal(conditionsText(html), "业主 虚构业主甲 电站名称 全部电站 年度 2031 月度 01 – 12 统计");
  const period = gridPeriod(controls.month, true, controls.filters);
  assert.deepEqual([period.year, period.start, period.end], ["2031", 1, 12]);
});

test("月度分析按工作台年月显示月份与统计，查询起止为同一个月", () => {
  const html = renderToStaticMarkup(
    createElement(StatisticsConditions, {
      ...controls,
      kind: "monthly-analysis",
    }),
  );
  assert.equal(conditionsText(html), "月份 2031-02 统计");
  const period = gridPeriod(controls.month, false, controls.filters);
  assert.deepEqual([period.year, period.start, period.end], ["2031", 2, 2]);
});

test("月度分析可在同一行条件中核对虚构业主、授权电站与工作台月份", () => {
  const html = renderToStaticMarkup(
    createElement(StatisticsConditions, {
      ...controls,
      kind: "monthly-analysis",
      scope: { ...scope, station: { ...scope.station, value: "demo" } },
    }),
  );
  assert.equal(conditionsText(html), "业主 虚构业主甲 电站名称 虚构电站乙 月份 2031-02 统计");
});
