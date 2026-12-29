import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ProductionBody } from "../src/app/dashboard/reports/production-body";
import { productionRows, type StatisticsSite, statisticsCsv } from "../src/app/dashboard/reports/production-statistics";
import { daysInMonth } from "../src/app/dashboard/reports/report";
import assert from "node:assert/strict";
import test from "node:test";

function site(id: string, owner: string, actualKwh = 0): StatisticsSite {
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = `2030-${String(index + 1).padStart(2, "0")}`;
    const calendarDays = daysInMonth(month);
    const metric = {
      planKwh: 10000,
      actualKwh,
      dayCount: calendarDays,
      completionRate: actualKwh / 100,
      deviationKwh: actualKwh - 10000,
    };
    const empty = { planKwh: null, actualKwh: null, dayCount: 0, completionRate: null, deviationKwh: null };
    return {
      month,
      calendarDays,
      exportPlanVersion: 1,
      metrics: { export: metric, generation: metric, import: empty, auxiliary: empty },
      analysis: { limitedDays: null, curtailedKwh: null, faultLossKwh: null },
    };
  });
  return {
    stationId: id,
    name: `虚构站${id}`,
    owner: `虚构业主${owner}`,
    capacityMW: 5,
    grid: { year: "2030", stationId: id, months, total: months[0] },
    statistics: {
      projectId: "sample",
      project: "虚构项目",
      province: "虚构省份",
      approvedMW: 5,
      connectedMW: 4,
      zeroDays: Object.fromEntries(months.map((row) => [row.month, actualKwh ? 0 : row.calendarDays])),
      external: {},
    },
  };
}

function render(table: ReturnType<typeof productionRows>, annual: boolean) {
  const total = table.lines.find((line) => line.summary && line.key === "total");
  assert.ok(total);
  const html = renderToStaticMarkup(createElement(ProductionBody, { table, annual, total }));
  assert.ok(html.includes('data-name="true"'));
  return Array.from(html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g), (match) => match[1].replaceAll(' data-name="true"', ""));
}

test("月报按筛选后各业主的可见站行合并至小计，保留进度提示与覆盖站数", () => {
  const table = productionRows(
    [site("甲", "一"), site("乙", "二"), site("丙", "一"), site("丁", "二", 10000)],
    "2030-06",
    false,
    0.5,
    true,
  );
  const rows = render(table, false);
  assert.equal(rows.length, 6);
  assert.match(rows[0], /rowspan="3">虚构业主一.*虚构站甲.*落后/i);
  assert.match(rows[1], /^<td>虚构省份<\/td><td>虚构站丙/);
  assert.match(rows[2], /^<td><\/td><td class="bg-foreground\/10">小计/);
  assert.match(rows[3], /rowspan="2">虚构业主二.*虚构站乙/i);
  assert.match(rows[5], /^<td><\/td><td><\/td><td class="bg-foreground\/20">合计/);
  assert.equal(table.lines.at(-1)?.cells[2], "3 座电站");
});

test("年报站内跨至小计，单站业主含合计，屏幕两位月份且导出保留年月和原分组", () => {
  const source = site("甲", "一");
  source.grid.months = source.grid.months.slice(2, 5);
  const table = productionRows([source], "2030-03", true, 1, false);
  const before = statisticsCsv("虚构期间", table, "虚构演示");
  const rows = render(table, true);
  assert.match(
    rows[0],
    /rowspan="5">虚构业主一.*rowspan="4">虚构省份.*rowspan="4">虚构站甲.*rowspan="4">5.000.*<td>03<\/td>/i,
  );
  assert.match(rows[1], /^<td>04<\/td>.*<td>0\.000<\/td>.*<td>—<\/td>/);
  assert.match(rows[2], /^<td>05<\/td>/);
  assert.match(rows[3], /^<td class="bg-foreground\/10">小计/);
  assert.match(
    rows[4],
    /^<td><\/td><td class="bg-foreground\/20">合计.*>5\.000<\/td><td class="bg-foreground\/20"><\/td>/,
  );
  assert.equal(statisticsCsv("虚构期间", table, "虚构演示"), before);
  assert.match(decodeURIComponent(before), /2030-03.*\r\n[\s\S]*合计.*1 座电站/);
});

test("年报同一业主的各站保留独立分组，合计在站名列，缺失容量保留缺值", () => {
  const stations = [site("甲", "一"), site("乙", "一")];
  stations[1].statistics.approvedMW = null;
  for (const station of stations) station.grid.months = station.grid.months.slice(9, 11);
  const rows = render(productionRows(stations, "2030-10", true, 1, false), true);
  assert.equal(rows.length, 7);
  assert.match(rows[0], /rowspan="3">虚构业主一.*虚构站甲.*<td>10<\/td>/i);
  assert.match(rows[3], /rowspan="3">虚构业主一.*虚构站乙.*rowspan="3">—/i);
  assert.match(rows[6], /^<td><\/td><td><\/td><td class="bg-foreground\/20">合计.*>—<\/td>/);
});
