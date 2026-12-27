import { type Execution, taskGroups } from "../src/app/dashboard/work/home/overview";
import assert from "node:assert/strict";
import test from "node:test";

function counts(assigned: number, returned: number, submitted: number, archived: number) {
  return {
    total: assigned + returned + submitted + archived,
    inProgressCount: assigned + returned,
    byStatus: { assigned, returned, submitted, archived },
  };
}

function months(first: ReturnType<typeof counts>, second: ReturnType<typeof counts>) {
  return Array.from({ length: 12 }, (_, index) => ({
    month: `2026-${String(index + 1).padStart(2, "0")}`,
    ...([first, second][index] ?? counts(0, 0, 0, 0)),
  }));
}

const report: Execution = {
  stationId: "虚构示例站",
  year: "2026",
  startMonth: 1,
  endMonth: 12,
  taskType: "all",
  groups: [
    {
      taskType: "production",
      dateField: "startDate",
      summary: counts(4, 5, 3, 9),
      byMonth: months(counts(3, 2, 1, 7), counts(1, 3, 2, 2)),
    },
    {
      taskType: "inspection",
      dateField: "assignedAt",
      summary: counts(5, 2, 4, 8),
      byMonth: months(counts(1, 1, 3, 6), counts(4, 1, 1, 2)),
    },
  ],
};

test("虚构站当月生产与巡检分列，执行中的待填报与退回使用同一期间的现态", () => {
  const rows = taskGroups(report, report.stationId, "2026-01", false);
  assert.ok(rows);
  const [production, inspection] = rows;
  assert.deepEqual(production.details, [
    { label: "已完成 · 已归档", value: 7 },
    { label: "执行中 · 待填报", value: 3 },
    { label: "执行中 · 已退回", value: 2 },
    { label: "待审核", value: 1 },
  ]);
  assert.deepEqual(
    inspection.details.map((item) => item.value),
    [6, 1, 1, 3],
  );
  assert.deepEqual(
    production.parts.map(({ value, percent }) => [value, percent]),
    [
      [7, 53.85],
      [5, 38.46],
      [1, 7.69],
    ],
  );
  assert.deepEqual(
    inspection.parts.map(({ value, percent }) => [value, percent]),
    [
      [6, 54.55],
      [2, 18.18],
      [3, 27.27],
    ],
  );
});

test("切换全年后，两类任务的总数与四个分项都取年度汇总", () => {
  const rows = taskGroups(report, report.stationId, "2026-01", true);
  assert.deepEqual(
    rows?.map(({ total, details }) => [total, ...details.map((item) => item.value)]),
    [
      [21, 9, 4, 5, 3],
      [19, 8, 5, 2, 4],
    ],
  );
});

test("本月已报零任务时，数量、占比和分项均保留零值", () => {
  const rows = taskGroups(report, report.stationId, "2026-03", false);
  assert.ok(rows);
  for (const { total, parts, details } of rows) {
    assert.equal(total, 0);
    assert.deepEqual(
      parts.map((item) => item.percent),
      [0, 0, 0],
    );
    assert.deepEqual(
      details.map((item) => item.value),
      [0, 0, 0, 0],
    );
  }
});
