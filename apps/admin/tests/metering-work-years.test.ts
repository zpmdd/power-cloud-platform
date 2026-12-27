import {
  type AnnualPlans,
  catalogLines,
  planExport,
  planLines,
  planTable,
} from "../src/app/dashboard/metering/plan-rows";
import assert from "node:assert/strict";
import test from "node:test";

const a = { id: "sample-a", name: "虚构甲站", capacityMW: 1 };
const b = { id: "sample-b", name: "虚构乙站", capacityMW: 2 };

function annual(stationId: string, year: string, generation: number | null, exported: number | null): AnnualPlans {
  const amounts = (generated: number | null, sent: number | null) => ({
    metrics: { generation: { planKwh: generated }, export: { planKwh: sent } },
  });
  return {
    stationId,
    year,
    months: Array.from({ length: 12 }, (_, i) => ({
      month: `${year}-${String(i + 1).padStart(2, "0")}`,
      exportPlanVersion: i === 11 && exported !== null ? 3 : null,
      ...amounts(i === 0 ? generation : null, i === 11 ? exported : null),
    })),
    total: amounts(generation, exported),
    planNotes: { generation: { version: 0, note: null }, export: { version: 2, note: `虚构备注 ${year}` } },
  };
}

test("空年度按年降序列出各站已建计划，零值、版次与导出备注各归本行", () => {
  const reports = [
    catalogLines(a, { stationId: a.id, years: [annual(a.id, "2032", 0, 501), annual(a.id, "2031", null, 128)] }),
    catalogLines(b, { stationId: b.id, years: [annual(b.id, "2032", 12000, null)] }),
  ];
  const { rows, incomplete } = planTable(reports, { year: "", kind: "all" });
  assert.deepEqual(incomplete, []);
  assert.deepEqual(
    rows.map((line) => [line.site.id, line.year, line.kind, line.total]),
    [
      [a.id, "2032", "generation", 0],
      [a.id, "2032", "export", 501],
      [b.id, "2032", "generation", 12000],
      [a.id, "2031", "export", 128],
    ],
  );
  assert.deepEqual(rows[3].months[11], { month: "2031-12", kwh: 128, version: 3 });
  const exported = planExport(rows, (site) => site.name);
  assert.deepEqual(exported.rows[0].slice(3, 6), ["0.0000", "0.0000", ""]);
  assert.deepEqual(exported.rows[3].slice(-2), ["0.0128", "虚构备注 2031"]);
  assert.deepEqual(planTable(reports, { year: "", kind: "export" }).rows, [rows[1], rows[3]]);
});

test("没有历年记录时不补年，指定单年后只提供该年所选类型的空缺月份", () => {
  const catalog = catalogLines(a, { stationId: a.id, years: [] });
  assert.deepEqual(planTable([catalog], { year: "", kind: "all" }), { rows: [], incomplete: [] });
  const report = annual(a.id, "2033", null, 0);
  const lines = planLines(a, report.year, report);
  const generation = planTable([lines], { year: report.year, kind: "generation" });
  assert.deepEqual(generation.rows, []);
  assert.deepEqual(generation.incomplete, [lines[0]]);
  assert.equal(generation.incomplete[0].months[0].month, "2033-01");
  const grid = planTable([lines], { year: report.year, kind: "export" });
  assert.deepEqual(grid.rows, [lines[1]]);
  assert.equal(grid.rows[0].total, 0);
});
