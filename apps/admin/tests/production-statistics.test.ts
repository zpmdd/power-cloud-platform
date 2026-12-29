import type { PlanRow } from "../src/app/dashboard/metering/metering";
import {
  analysisRows,
  calendarProgress,
  productionRows,
  type StatisticsSite,
  statisticsCsv,
} from "../src/app/dashboard/reports/production-statistics";
import { daysInMonth } from "../src/app/dashboard/reports/report";
import assert from "node:assert/strict";
import test from "node:test";

function sample(id: string): StatisticsSite {
  const months: PlanRow[] = Array.from({ length: 12 }, (_, index) => {
    const month = `2026-${String(index + 1).padStart(2, "0")}`;
    const days = daysInMonth(month);
    const measured = { planKwh: 100000, actualKwh: 60000, dayCount: days, completionRate: 60, deviationKwh: -40000 };
    const auxiliary = { ...measured, planKwh: null, actualKwh: 2000, completionRate: null, deviationKwh: null };
    return {
      month,
      exportPlanVersion: 1,
      calendarDays: days,
      metrics: { export: measured, generation: measured, import: auxiliary, auxiliary },
      analysis: { limitedDays: 3, curtailedKwh: 15000, curtailedDays: days, faultLossKwh: 2000, faultLossDays: days },
    };
  });
  return {
    stationId: id,
    name: `虚构电站${id}`,
    capacityMW: 5,
    owner: "虚构业主",
    grid: { stationId: id, year: "2026", months, total: months[0] },
    statistics: {
      approvedMW: 6,
      connectedMW: 4,
      projectId: "SAMPLE",
      project: "虚构项目部",
      province: "虚构省份",
      zeroDays: Object.fromEntries(months.map(({ month }) => [month, 1])),
      external: Object.fromEntries(months.map(({ month, calendarDays }) => [month, { kwh: 1000, days: calendarDays }])),
    },
  };
}

test("月报区分当月和截至当月的全年完成率，站行突出并按业主小计", () => {
  const elapsed = calendarProgress("2026-06", new Date("2026-06-30T00:00:00+08:00"));
  const table = productionRows([sample("甲"), sample("乙")], "2026-06", false, elapsed, true);
  assert.equal(table.lines.length, 4);
  assert.equal(table.lines[0].lag, true);
  assert.deepEqual(table.lines[0].cells.slice(6), ["60.00", "30.00", "15.00", 1, "4.000"]);
  assert.deepEqual(table.lines[2].cells.slice(6), ["60.00", "30.00", "15.00", 2, "8.000"]);
});

test("年度按站逐月累计电量与小时数，容量只计一次，导出保持列顺序", () => {
  const table = productionRows([sample("甲")], "2026-01", true, 1, false);
  assert.equal(table.lines.length, 14);
  assert.equal(table.lines[0].span, 12);
  assert.deepEqual(table.lines[12].cells.slice(4), [
    "小计",
    "120.00",
    "72.0000",
    "60.00",
    "2.4000",
    "180.00",
    12,
    "4.000",
  ]);
  const csv = decodeURIComponent(statisticsCsv("2026 年", table, "虚构演示").split(",")[1]);
  assert.ok(csv.includes('"月份","计划上网电量（万kWh）","上网电量（万kWh）","完成率（%）","下网电量（万kWh）"'));
  assert.ok(csv.includes('"小计","120.00","72.0000"'));
});

test("同一项目两站的限电、故障、外因损失独立加回", () => {
  const table = analysisRows([sample("甲"), sample("乙")], "2026-05");
  assert.equal(table.lines.length, 1);
  assert.deepEqual(table.chart, [{ label: "虚构项目部", values: [30000, 4000, 2000] }]);
  assert.deepEqual(table.lines[0].cells.slice(-3), [62, 62, 62]);
  assert.deepEqual(table.lines[0].cells.slice(4, 11), [
    "20.00",
    "0.40000",
    "0.20000",
    "60.00",
    "75.00",
    "62.00",
    "61.00",
  ]);
});

test("虚构站发电图沿用上网负偏差筛选，逐月合计不重复计入小计", () => {
  const first = sample("甲");
  const second = sample("乙");
  const june = first.grid.months[5];
  june.metrics.generation = { planKwh: null, actualKwh: 0, dayCount: 1, completionRate: null, deviationKwh: null };
  for (const row of second.grid.months) {
    row.metrics.export = { ...row.metrics.export, actualKwh: 100000, completionRate: 100, deviationKwh: 0 };
  }
  const sites = [first, second];
  const monthly = productionRows(sites, "2026-06", false, 0.49, true);
  assert.deepEqual(monthly.chart, [{ label: first.name, values: [0, null] }]);
  const annual = productionRows(sites, "2026-06", true, 0.49, false);
  assert.equal(annual.chart.length, 12);
  assert.deepEqual(annual.chart[5], { label: "6 月", values: [60000, 100000] });
  assert.deepEqual(annual.chart[6], { label: "7 月", values: [120000, 200000] });
});
