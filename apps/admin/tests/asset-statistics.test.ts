import { emptyFilters } from "../src/app/dashboard/assets/assets";
import { comparisonCSV, comparisonTable, type StationStats } from "../src/app/dashboard/assets/comparison";
import assert from "node:assert/strict";
import test from "node:test";

function station(name: string, approvedMW: number | null): StationStats {
  return {
    stationName: `虚构电站${name}`,
    stationId: name,
    owner: "虚构业主",
    energyType: "光伏",
    capacityMW: 8,
    approvedMW,
    total: 3,
    componentCount: 4,
    marked: 1,
    unmarked: 2,
    locked: 0,
    byStatus: { normal: 3, warning: 0 },
    byType: { 逆变器: 2, 气象仪: 1, 线路: 0 },
    byModel: {},
    byArea: {},
  };
}

test("设备台账按类型固定顺序，保留其他类型并逐列合计", () => {
  const table = comparisonTable([station("甲", 6), station("乙", 7)], ["气象仪", "逆变器"], true);
  assert.deepEqual(table.headers.slice(0, 13), [
    "序号",
    "电站名称",
    "核定容量（MW）",
    "线路",
    "主变",
    "SVG",
    "高压开关柜",
    "接地变",
    "箱变",
    "风机",
    "逆变器",
    "组件",
    "类型 · 气象仪",
  ]);
  assert.equal(table.body[0][0], "001");
  assert.deepEqual(table.footer.slice(0, 13), ["", "合计", "13.000", 0, "", "", "", "", "", "", 4, "", 2]);
  assert.equal(table.footer.length, table.headers.length);
  assert.equal(table.footer[table.headers.indexOf("全站装机 (MW)")], 16);
  assert.ok(comparisonCSV(table, emptyFilters).includes('"合计","13.000"'));
});

test("未维护核定容量的站点保留数量，装机量仍按全站单独汇总", () => {
  const rows = [station("甲", 7), station("乙", null)];
  const table = comparisonTable(rows, ["逆变器"], true);
  assert.equal(table.body[1][2], "");
  assert.equal(table.footer[2], "");
  assert.equal(table.footer[table.headers.indexOf("逆变器")], 4);
  assert.deepEqual(comparisonTable(rows, ["逆变器"]).footer.slice(3), [16, 6, 8, 2, 0, 4]);
});
