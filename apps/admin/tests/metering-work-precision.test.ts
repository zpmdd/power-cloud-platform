import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DailyValues } from "../src/app/dashboard/metering/daily-details";
import {
  amount,
  decimal,
  type PlanRow,
  parseReading,
  type Reading,
  readingDigits,
} from "../src/app/dashboard/metering/metering";
import { DailyTrend } from "../src/app/dashboard/metering/monthly";
import { type Change, ChangeList } from "../src/app/dashboard/metering/reading-dialog";
import { productionRows, type StatisticsSite, statisticsCsv } from "../src/app/dashboard/reports/production-statistics";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构上下网读数在两种单位间精确回填，计划与其他电量仍按整数 kWh", () => {
  const sent = parseReading("12.34567", "万 kWh", "exportKwh");
  const received = parseReading("201.4", "kWh", "importKwh");
  assert.equal(sent, 123456.7);
  assert.equal(received, 201.4);
  assert.equal(parseReading(decimal(sent, "kWh"), "kWh", "exportKwh"), sent);
  assert.equal(parseReading(decimal(received, "万 kWh"), "万 kWh", "importKwh"), received);
  assert.equal(decimal(0.1 + 0.2, "万 kWh"), "0.00003");
  assert.equal(amount(-12.3, "万 kWh"), "-0.00123");
  assert.equal(decimal(123450, "万 kWh"), "12.3450");
  assert.equal(parseReading("12.3450", "万 kWh"), 123450);
  assert.equal(readingDigits("kWh"), 0);
  for (const field of ["kwh", "auxiliaryKwh", "curtailedKwh", "faultLossKwh"] as const) {
    assert.equal(readingDigits("kWh", field), 0);
    assert.equal(readingDigits("万 kWh", field), 4);
  }
});

test("虚构日报修订前后的缺报、零值与十分位同时可见", () => {
  const day: Reading = {
    date: "2028-04-02",
    generationKwh: null,
    generationVersion: null,
    version: 2,
    exportKwh: 123456.7,
    importKwh: 201.4,
    auxiliaryKwh: null,
    curtailedKwh: 0,
    faultLossKwh: null,
    limited: null,
  };
  const change: Change = {
    version: 2,
    role: "operator",
    reason: "虚构读数修订",
    at: "2028-04-03T09:00:00+08:00",
    before: { exportKwh: parseReading("", "kWh", "exportKwh"), importKwh: parseReading("0", "kWh", "importKwh") },
    after: { exportKwh: day.exportKwh, importKwh: day.importKwh },
  };
  assert.deepEqual(change.before, { exportKwh: null, importKwh: 0 });
  const detail = renderToStaticMarkup(createElement(DailyValues, { day, stationName: "虚构站", unit: "万 kWh" }));
  assert.match(detail.replace(/<[^>]+>/g, ""), /日上网电量（万 kWh）12\.34567日下网电量（万 kWh）0\.02014/);
  const history = renderToStaticMarkup(createElement(ChangeList, { changes: [change], unit: "kWh" }));
  const text = history.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /V2 · 修订.*上网电量 — 123,456\.7 kWh 下网电量 0 kWh 201\.4 kWh/);
  const trend = renderToStaticMarkup(
    createElement(DailyTrend, {
      data: { month: "2028-04", calendarDays: 30, days: [day, { ...day, date: "2028-04-04", exportKwh: 0 }] },
      kind: "export",
      unit: "万 kWh",
    }),
  );
  assert.ok(trend.includes("2028-04-02，实绩 12.34567 万 kWh"));
  assert.ok(trend.includes("2028-04-03，实绩 无数据"));
  assert.ok(trend.includes("2028-04-04，实绩 0 万 kWh"));
});

test("虚构日报修订按所选单位显示发电读数，限电和明细沿用各自口径", () => {
  const entry = { version: 2, role: "operator" as const, reason: "虚构修订", at: "2028-04-03T09:00:00+08:00" };
  const render = (change: Change, unit: "kWh" | "万 kWh") =>
    renderToStaticMarkup(createElement(ChangeList, { changes: [change], unit }))
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  const generation = { ...entry, before: { generationKwh: 0 }, after: { generationKwh: 10000 } };
  assert.match(render(generation, "kWh"), /发电量 0 kWh 10,000 kWh/);
  assert.match(render(generation, "万 kWh"), /发电量 0\.0000 万 kWh 1\.0000 万 kWh/);
  const independent = {
    ...entry,
    before: { exportKwh: 123456.7, limited: false },
    after: { exportKwh: null, limited: true, details: { peakLoadMW: 2, dispatchLimitLossKwh: 0 } },
  };
  assert.match(
    render(independent, "万 kWh"),
    /上网电量 12\.34567 万 kWh — 限电状态 未限电 限电 日最高负荷（MW） 原值 — 现值 2 日调度限负荷损失电量（万 kWh） 原值 — 现值 0\.0000 虚构修订/,
  );
});

test("虚构年报月行及导出保留上下网实际第五位", () => {
  const month = "2028-04";
  const empty = { planKwh: null, actualKwh: null, dayCount: 0, completionRate: null, deviationKwh: null };
  const row: PlanRow = {
    month,
    exportPlanVersion: null,
    calendarDays: 30,
    metrics: {
      export: { ...empty, actualKwh: 123456.7, dayCount: 1 },
      import: { ...empty, actualKwh: 201.4, dayCount: 1 },
      generation: empty,
      auxiliary: empty,
    },
    analysis: { limitedDays: null, curtailedKwh: null, faultLossKwh: null },
  };
  const site: StatisticsSite = {
    stationId: "example",
    name: "虚构站",
    owner: "虚构业主",
    capacityMW: 1,
    grid: { stationId: "example", year: "2028", months: [row], total: row },
    statistics: {
      approvedMW: 1,
      connectedMW: 1,
      province: null,
      projectId: "sample",
      project: "虚构项目部",
      zeroDays: { [month]: null },
      external: { [month]: { kwh: null, days: 0 } },
    },
  };
  const annual = productionRows([site], month, true, 0, false);
  assert.deepEqual(annual.lines[0].cells.slice(6, 9), ["12.34567", null, "0.02014"]);
  const csv = decodeURIComponent(statisticsCsv(month, annual, "虚构年报").split(",")[1]);
  assert.ok(csv.includes('"12.34567",,"0.02014"'));
});
