import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ProductionBody } from "../src/app/dashboard/reports/production-body";
import { productionRows, type StatisticsSite, statisticsCsv } from "../src/app/dashboard/reports/production-statistics";
import { daysInMonth } from "../src/app/dashboard/reports/report";
import assert from "node:assert/strict";
import test from "node:test";

function station(id: string, connectedMW: number | null, ...readings: (number | null)[]): StatisticsSite {
  const months = readings.map((actualKwh, index) => {
    const month = `2030-0${index + 1}`;
    const calendarDays = daysInMonth(month);
    const empty = { planKwh: null, actualKwh: null, completionRate: null, deviationKwh: null, dayCount: 0 };
    const sent = { ...empty, actualKwh, dayCount: actualKwh === null ? 0 : calendarDays };
    return {
      month,
      calendarDays,
      exportPlanVersion: null,
      metrics: { export: sent, generation: empty, import: empty, auxiliary: empty },
      analysis: { limitedDays: null, curtailedKwh: null, faultLossKwh: null },
    };
  });
  return {
    stationId: id,
    name: `虚构电站${id}`,
    owner: "虚构业主",
    capacityMW: 60,
    grid: { stationId: id, year: "2030", months, total: months[0] },
    statistics: {
      approvedMW: 50,
      connectedMW,
      province: null,
      projectId: "sample",
      project: "虚构项目",
      zeroDays: Object.fromEntries(months.map(({ month }) => [month, null])),
      external: {},
    },
  };
}

function checkHours(sites: StatisticsSite[], annual: boolean, expected: (string | null)[]) {
  const table = productionRows(sites, "2030-01", annual, 0, false);
  const index = table.headers.indexOf("等效利用小时数（h）");
  assert.deepEqual(
    table.lines.map((line) => line.cells[index]),
    expected,
  );
  const total = table.lines.at(-1);
  const html = renderToStaticMarkup(createElement(ProductionBody, { table, annual, total }));
  const rows = Array.from(html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g), (row) =>
    Array.from(row[1].matchAll(/<td[^>]*>(.*?)<\/td>/g), (cell) => cell[1]).at(-3),
  );
  assert.deepEqual(
    rows,
    expected.map((value) => value ?? "—"),
  );
  const csv = decodeURIComponent(statisticsCsv("虚构期间", table, "虚构演示").split(",")[1]);
  const values = csv
    .trimEnd()
    .split("\r\n")
    .slice(1)
    .map((line) => line.split(",")[index + 1]);
  assert.deepEqual(
    values,
    expected.map((value) => (value === null ? "" : `"${value}"`)),
  );
}

test("月报两种并网容量算出 1.005 小时，明细、小计和合计均进位", () => {
  checkHours([station("甲", 48, 48240), station("乙", 35.5, 35677.5)], false, ["1.01", "1.01", "1.01", "1.01"]);
});

test("年报先汇总上网电量再计算站小计，合计容量按站只计一次", () => {
  checkHours([station("甲", 48, 48240, 48240), station("乙", 35.5, 0, 35500)], true, [
    "1.01",
    "1.01",
    "2.01",
    "0.00",
    "1.00",
    "1.00",
    "1.58",
  ]);
});

test("试算沿用未截位的容量，未报上网量或未维护并网容量时留空", () => {
  checkHours([station("甲", 1.0004, 1005.1), station("乙", 35.5, null), station("丙", null, 1000)], false, [
    "1.00",
    null,
    null,
    null,
    null,
  ]);
});
