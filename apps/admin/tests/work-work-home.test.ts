import {
  equipmentTotals,
  generationMix,
  moduleSummary,
  type SiteEnergy,
} from "../src/app/dashboard/work/home/overview";
import assert from "node:assert/strict";
import test from "node:test";

const sites: SiteEnergy[] = [
  {
    stationId: "虚构风电甲",
    energyType: "风电",
    monthly: { actualKwh: 12501, dayCount: 2 },
    annual: { actualKwh: 30002, dayCount: 5 },
  },
  {
    stationId: "虚构光伏乙",
    energyType: "光伏",
    monthly: { actualKwh: 0, dayCount: 1 },
    annual: { actualKwh: 8000, dayCount: 4 },
  },
  {
    stationId: "虚构风电丙",
    energyType: "风电",
    monthly: { actualKwh: null, dayCount: 0 },
    annual: { actualKwh: 4999, dayCount: 3 },
  },
];

test("授权站月发电量按能源类型归集实报电量与站日，保留实报零", () => {
  assert.deepEqual(generationMix(sites, "monthly"), {
    actualKwh: 12501,
    reported: 2,
    dayCount: 3,
    sources: [
      { name: "风电", actualKwh: 12501, count: 2 },
      { name: "光伏", actualKwh: 0, count: 1 },
      { name: "储能", actualKwh: null, count: 0 },
      { name: "其他", actualKwh: null, count: 0 },
    ],
  });
});

test("全年与本站使用相应站点的全年实报数据", () => {
  const year = generationMix(sites, "annual");
  assert.equal(year.actualKwh, 43001);
  assert.equal(year.sources[0].actualKwh, 35001);
  assert.equal(year.dayCount, 12);
  const solar = generationMix([sites[1]], "annual");
  assert.equal(solar.actualKwh, 8000);
  assert.deepEqual(solar.sources, [
    { name: "风电", actualKwh: null, count: 0 },
    { name: "光伏", actualKwh: 8000, count: 1 },
    { name: "储能", actualKwh: null, count: 0 },
    { name: "其他", actualKwh: null, count: 0 },
  ]);
});

test("月年发电量的其他只占一格，未分类独立列出", () => {
  const rows = [
    { ...sites[0], stationId: "虚构甲", energyType: "未分类" },
    { ...sites[1], stationId: "虚构乙", energyType: "其他" },
  ];
  for (const period of ["monthly", "annual"] as const) {
    assert.deepEqual(generationMix(rows, period).sources.slice(3), [
      { name: "其他", actualKwh: rows[1][period].actualKwh, count: 1 },
      { name: "未分类", actualKwh: rows[0][period].actualKwh, count: 1 },
    ]);
  }
});

test("虚构设备台账按类型合计，保留明示零值，区分未列类型", () => {
  const stats = equipmentTotals([
    { total: 4, byType: { 主变: 1, 逆变器: 3, 风机: 0 } },
    { total: 3, byType: { SVG: 1, 逆变器: 2 } },
  ]);
  assert.equal(stats.total, 7);
  assert.equal(stats.count("逆变器"), 5);
  assert.equal(stats.count("SVG"), 1);
  assert.equal(stats.count("风机"), 0);
  assert.equal(stats.count("组件"), null);
  assert.deepEqual(moduleSummary([{ pvModuleCount: 1200 }, {}, { pvModuleCount: 0 }]), { sum: 1200, reported: 2 });
  assert.deepEqual(moduleSummary([{ pvModuleCount: null }]), { sum: null, reported: 0 });
});
