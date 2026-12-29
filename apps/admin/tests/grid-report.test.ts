import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Summary } from "../src/app/dashboard/metering/metering";
import {
  type Filters,
  type GridReport,
  GridResults,
  initialFilters,
  initialReport,
} from "../src/app/dashboard/reports/grid-report";
import { validMetric } from "../src/app/dashboard/reports/owner-data";
import { aggregate, daysInMonth, gridKwhSum, validComparison } from "../src/app/dashboard/reports/report";
import assert from "node:assert/strict";
import test from "node:test";

test("上网与业主菜单直达各自报表，旧报表地址仍从发电汇总开始", () => {
  assert.equal(initialReport("grid-statistics"), "grid-month");
  assert.equal(initialReport("owner-comparison"), "owners");
  assert.equal(initialReport(), "generation");
});

test("虚构电站上下网实绩保留十分之一度，按原量合计后计算偏差和完成率", () => {
  const rows = [
    { planKwh: 5, actualKwh: 2.1, dayCount: 1 },
    { planKwh: 7, actualKwh: 4.2, dayCount: 1 },
  ];
  assert.ok(rows.every((row) => validMetric(row, 30, true)));
  const result = aggregate(rows);
  assert.deepEqual(result, { planKwh: 12, actualKwh: 6.3, comparable: 2, deviationKwh: -5.7, completionRate: 52.5 });
  assert.ok(validComparison(result, true));
  assert.equal(gridKwhSum([0.1, 0.2, null]), 0.3);
  assert.equal(aggregate([{ planKwh: 32, actualKwh: 0.1 }]).completionRate, 0.31);
});

function summary(calendarDays: number, supplied: number, received: number): Summary {
  const empty = { planKwh: null, actualKwh: null, dayCount: 0, deviationKwh: null, completionRate: null };
  return {
    calendarDays,
    metrics: {
      generation: empty,
      auxiliary: empty,
      export: supplied
        ? { planKwh: supplied, actualKwh: 0, dayCount: supplied, deviationKwh: -supplied, completionRate: 0 }
        : empty,
      import: received ? { ...empty, actualKwh: 0, dayCount: received } : empty,
    },
    analysis: { limitedDays: null, curtailedKwh: null, faultLossKwh: null },
  };
}

function render(months: GridReport["months"], total: Summary, status: Filters["status"] = "all", annual = true) {
  const report = { stationId: "虚构站", year: months[0]?.month.slice(0, 4) ?? "2026", months, total };
  const html = renderToStaticMarkup(
    createElement(GridResults, {
      report,
      annual,
      filters: { ...initialFilters, status },
      label: "虚构报表",
      reset: assert.fail,
      visit: assert.fail,
    }),
  );
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

test("全年和筛选合计即使已报天数相同，仍按各自命中月份显示自然天数", () => {
  const months = Array.from({ length: 12 }, (_, i) => {
    const month = `2026-${String(i + 1).padStart(2, "0")}`;
    const days = daysInMonth(month);
    const count = i < 9 ? 0 : days;
    return { month, exportPlanVersion: count ? 1 : null, ...summary(days, count, count) };
  });
  const year = render(months, summary(365, 92, 92));
  const filtered = render(months.slice(9), summary(92, 92, 92), "behind");
  assert.ok(year.includes("已报 / 自然天数"));
  for (const [text, days] of [
    [year, 365],
    [filtered, 92],
  ] as const) {
    assert.ok(text.includes(`已报 92 / ${days} 天`));
    assert.ok(text.includes(`上网 92 / ${days} 天 下网 92 / ${days} 天`));
  }
  assert.ok(year.includes("上网 0 / 28 天 下网 0 / 28 天"));
});

test("闰月单方向实报零计一天，旧版缺天数标为未知，显式零保留", () => {
  const row = { month: "2028-02", exportPlanVersion: 1, ...summary(29, 1, 0) };
  assert.ok(render([row], row).includes("上网 1 / 29 天 下网 0 / 29 天"));
  Reflect.deleteProperty(row.metrics.export, "dayCount");
  for (const annual of [true, false]) {
    const text = render([row], row, "all", annual);
    assert.ok(text.includes("已报 — / 29 天"));
    assert.ok(text.includes("已报 0 / 29 天"));
    assert.equal(text.includes("上网 — / 29 天 下网 0 / 29 天"), annual);
    assert.doesNotMatch(text, /undefined|null/);
  }
});

test("筛选无命中不展示年表和天数", () => {
  const text = render([], summary(0, 0, 0), "reached");
  assert.ok(text.includes("没有符合“已完成”条件的月份"));
  assert.doesNotMatch(text, /各月小计|自然天数|已报 0/);
});
