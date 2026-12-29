import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { PlanRow, Reading } from "../src/app/dashboard/metering/metering";
import { readGridReconciliation } from "../src/app/dashboard/reports/grid-reconciliation";
import { dayRows } from "../src/app/dashboard/reports/grid-reconciliation-export";
import { ReconciliationDetails, readingSummary } from "../src/app/dashboard/reports/grid-reconciliation-panel";
import { assumeCurtailment, planProgress, trialForMonth } from "../src/app/dashboard/reports/grid-reconciliation-trial";
import { csvCell } from "../src/app/dashboard/reports/owner-data";
import assert from "node:assert/strict";
import test from "node:test";

// 虚构月报和日报，合计值独立给出。前两日分别有上下网实绩，第三日两项实报零。
function readMonth(revised = false) {
  const stationId = "demo";
  const month = "2027-02";
  const dates = Array.from({ length: 28 }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const days: Reading[] = dates.slice(0, 3).map((date, i) => ({
    date,
    version: i === 0 && revised ? 5 : 4,
    generationVersion: 2,
    generationKwh: i === 0 ? 10 : 0,
    exportKwh: [revised ? 7.2 : 7.1, 1.2, 0][i],
    importKwh: [revised ? 0.2 : 0.1, 0.2, 0][i],
    auxiliaryKwh: null,
    limited: i === 0,
    curtailedKwh: i === 0 ? 2 : 0,
    faultLossKwh: 0,
  }));
  const row: PlanRow = {
    month,
    calendarDays: 28,
    exportPlanVersion: 3,
    metrics: {
      generation: { planKwh: 10, actualKwh: 10, dayCount: 3, deviationKwh: 0, completionRate: 100 },
      export: {
        planKwh: 10,
        actualKwh: revised ? 8.4 : 8.3,
        dayCount: 3,
        deviationKwh: revised ? -1.6 : -1.7,
        completionRate: revised ? 84 : 83,
      },
      import: { planKwh: null, actualKwh: revised ? 0.4 : 0.3, dayCount: 3, deviationKwh: null, completionRate: null },
      auxiliary: { planKwh: null, actualKwh: null, dayCount: 0, deviationKwh: null, completionRate: null },
    },
    analysis: { limitedDays: 1, flagDays: 3, curtailedKwh: 2, curtailedDays: 3, faultLossKwh: 0, faultLossDays: 3 },
  };
  const gridSnapshot = (revised ? "1" : "a").repeat(64);
  const report = {
    stationId,
    month,
    gridSnapshot,
    asOf: revised ? "2027-03-02T10:00:00+08:00" : "2027-03-01T10:00:00+08:00",
    snapshot: (revised ? "2" : "b").repeat(64),
    meter: { stationId, ...row, days, snapshot: (revised ? "3" : "c").repeat(64) },
    generation: { stationId, month, planKwh: 10, planVersion: 1, missingDates: dates.slice(3) },
    defects: { stationId, items: [], stats: { stationId, total: 0 }, snapshot: "d".repeat(64) },
  };
  return readGridReconciliation(
    stationId,
    month,
    { stationId, year: "2027", months: [row], total: row, snapshot: gridSnapshot },
    "year=2027&startMonth=2&endMonth=2&status=all",
    async <T>() => structuredClone(report) as T,
  );
}

test("虚构上下网日报按十分位核对，逐日导出行保留实报、版本、零和空缺", async () => {
  const { data, snapshot } = await readMonth();
  assert.deepEqual(data.issues, []);
  const check = data.checks[1];
  assert.deepEqual([check.value, check.reported, check.count, check.delta], [8.3, 8.3, 3, 0]);
  assert.deepEqual([data.plans[1].deviationKwh, data.plans[1].completionRate, data.plans[1].version], [-1.7, 83, 3]);
  assert.deepEqual(
    data.days.slice(0, 4).map((day) => day.imported),
    [0.1, 0.2, 0, null],
  );
  assert.deepEqual(
    dayRows(data)
      .slice(0, 4)
      .map((row) => row.slice(3, 5).map(csvCell).join(",")),
    ["7.1,4", "1.2,4", "0,4", ","],
  );
  const partial = trialForMonth(data, snapshot);
  if ("error" in partial) assert.fail(partial.error);
  assert.equal(partial.supplied.value, null);
});

test("虚构整月上网实绩的计划差、限电率和两种调整均按原值计算", () => {
  const days = Array.from({ length: 28 }, (_, i) => ({
    date: `2027-02-${String(i + 1).padStart(2, "0")}`,
    supplied: [7.1, 1.2][i] ?? 0,
    generation: i === 0 ? 10 : 0,
    limited: i === 0,
    curtailed: i === 0 ? 2 : 0,
    fault: 0,
    unverified: false,
  }));
  const trial = trialForMonth({ days, issues: [] }, "a".repeat(64));
  if ("error" in trial) assert.fail(trial.error);
  assert.deepEqual(trial.supplied, { count: 28, value: 8.3, denominator: 10.3, rate: "19.41748" });
  assert.equal(trial.difference, "2.75081");
  assert.deepEqual(planProgress(trial.supplied.value, 10, true), { rate: "83.000", delta: -1.7, reached: false });
  assert.deepEqual(assumeCurtailment(trial, 10, "1"), {
    value: 1,
    unchanged: "83.00000",
    added: "93.00000",
    deducted: "92.22222",
  });
});

test("虚构上下网读数修订后分别展示两次月合计和准确的日差", async () => {
  const old = await readMonth();
  const previous = readingSummary(old.data, old.asOf, old.snapshot);
  const current = await readMonth(true);
  const html = renderToStaticMarkup(
    createElement(ReconciliationDetails, { ...current, unit: "kWh", previous, changed: true }),
  );
  assert.ok(html.includes('aria-label="2027-02-01，上网电量 7.2 kWh，发电量 10 kWh"'));
  assert.ok(html.includes('aria-label="2027-02-03，上网电量 0 kWh，发电量 0 kWh"'));
  assert.ok(html.includes('aria-label="2027-02-04，上网电量 无数据，发电量 无数据"'));
  assert.match(html, /上网电量 · 当月已报合计 8\.3 kWh → 8\.4 kWh.*7\.1 → 7\.2.*\+0\.1 kWh/);
  assert.match(html, /下网电量 · 当月已报合计 0\.3 kWh → 0\.4 kWh.*0\.1 → 0\.2.*\+0\.1 kWh/);
});
