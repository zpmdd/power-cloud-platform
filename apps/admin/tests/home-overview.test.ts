import {
  capacityMix,
  carbonTrial,
  type Execution,
  gigawatts,
  taskGroups,
} from "../src/app/dashboard/work/home/overview";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构授权电站按能源分类计算站数和装机，兆瓦换算为吉瓦", () => {
  const sites = [
    { energyType: "光伏", capacityMW: 40.125 },
    { energyType: "风电", capacityMW: 30 },
    { energyType: "光伏", capacityMW: 15 },
    { energyType: "水电", capacityMW: 20 },
  ];
  const mix = capacityMix(sites);
  assert.ok(mix);
  assert.deepEqual(mix.counts, { 风电: 1, 光伏: 2, 储能: 0, 其他: 1 });
  assert.equal(gigawatts(mix.mw.光伏), "0.055125");
});

test("虚构生产与巡检任务一起切换月年，待审核和执行中分列", () => {
  function counts(assigned: number, submitted: number, returned: number, archived: number) {
    return {
      total: assigned + submitted + returned + archived,
      byStatus: { assigned, submitted, returned, archived },
      inProgressCount: assigned + returned,
    };
  }
  function months(first: ReturnType<typeof counts>, second: ReturnType<typeof counts>) {
    return Array.from({ length: 12 }, (_, index) => ({
      month: `2026-${String(index + 1).padStart(2, "0")}`,
      ...([first, second][index] ?? counts(0, 0, 0, 0)),
    }));
  }
  const report: Execution = {
    stationId: "虚构电站",
    year: "2026",
    startMonth: 1,
    endMonth: 12,
    taskType: "all",
    groups: [
      {
        taskType: "production",
        dateField: "startDate",
        summary: counts(21, 8, 2, 1),
        byMonth: months(counts(19, 5, 1, 0), counts(2, 3, 1, 1)),
      },
      {
        taskType: "inspection",
        dateField: "assignedAt",
        summary: counts(1, 3, 1, 2),
        byMonth: months(counts(1, 1, 1, 0), counts(0, 2, 0, 2)),
      },
    ],
  };
  const monthly = taskGroups(report, report.stationId, "2026-02", false);
  assert.deepEqual(
    monthly?.map((row) => row.parts.map(({ value }) => value)),
    [
      [1, 3, 3],
      [2, 0, 2],
    ],
  );
  const annual = taskGroups(report, report.stationId, "2026-02", true);
  assert.deepEqual(
    annual?.map(({ total }) => total),
    [32, 7],
  );
  assert.equal(annual?.[0].parts[0].percent, 3.13);
  const quietMonth = taskGroups(report, report.stationId, "2026-03", false);
  assert.deepEqual(
    quietMonth?.[0].parts.map((part) => part.percent),
    [0, 0, 0],
  );
});

test("虚构系数只乘已报千瓦时，实报零也可以试算", () => {
  assert.deepEqual(carbonTrial(25000, "0.123456"), { kg: "3,086.400", tenThousandTonnes: "0.00030864" });
  assert.deepEqual(carbonTrial(0, "0.123456"), { kg: "0.000", tenThousandTonnes: "0.000" });
});
