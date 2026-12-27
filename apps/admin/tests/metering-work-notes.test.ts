import { planExport, planHeaders, planLines } from "../src/app/dashboard/metering/plan-rows";
import assert from "node:assert/strict";
import test from "node:test";

test("发电和上网计划各自留版，年度备注排在原导出列之后", () => {
  const site = { id: "fixture", name: "虚构电站", capacityMW: 1 };
  const metric = (planKwh: number | null) => ({
    planKwh,
    actualKwh: null,
    dayCount: 0,
    deviationKwh: null,
    completionRate: null,
  });
  const summary = (generation: number | null, grid: number | null) => ({
    metrics: { generation: metric(generation), export: metric(grid), import: metric(null), auxiliary: metric(null) },
    calendarDays: 31,
    analysis: { limitedDays: null, curtailedKwh: null, faultLossKwh: null },
  });
  const year = "2032";
  const report = {
    stationId: site.id,
    year,
    months: Array.from({ length: 12 }, (_, i) => ({
      month: `${year}-${String(i + 1).padStart(2, "0")}`,
      exportPlanVersion: i === 0 ? 4 : null,
      ...(i === 0 ? summary(0, 5) : summary(null, null)),
    })),
    total: summary(0, 5),
  };
  const planNotes = {
    generation: { version: 2, note: "虚构年度安排，分期执行" },
    export: { version: 1, note: "虚构上网安排" },
  };
  const lines = planLines(site, year, { ...report, planNotes });
  const label = () => site.name;
  const { headers, rows } = planExport(lines, label);
  assert.deepEqual(headers, [...planHeaders, "备注"]);
  assert.deepEqual(
    rows.map((row) => row.at(-1)),
    [planNotes.generation.note, planNotes.export.note],
  );
  assert.equal(lines[1].annualNote?.version, 1);
  assert.equal(lines[1].months[0].version, 4);
  const old = planExport(planLines(site, year, report), label);
  assert.deepEqual(
    old.rows,
    rows.map((row) => [...row.slice(0, -1), ""]),
  );
});
