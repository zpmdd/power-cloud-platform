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
  reload: idle,
};

function text(html: string) {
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
  assert.match(text(html), /^业主 虚构业主甲 电站名称 虚构电站乙 月份 2031-02 .*负偏差.* 统计$/);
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
  assert.equal(text(html), "业主 虚构业主甲 电站名称 请选择 年度 2031 月度 01 – 12 统计");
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
  assert.equal(text(html), "月份 2031-02 统计");
  const period = gridPeriod(controls.month, false, controls.filters);
  assert.deepEqual([period.year, period.start, period.end], ["2031", 2, 2]);
});
