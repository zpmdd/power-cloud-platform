import type { PlanRow } from "../src/app/dashboard/metering/metering";
import {
  analysisRows,
  productionRows,
  type StatisticsSite,
  statisticsCsv,
} from "../src/app/dashboard/reports/production-statistics";
import assert from "node:assert/strict";
import test from "node:test";

const month = "2028-04";

function site(id: string, planKwh: number, actualKwh: number, imported: number): StatisticsSite {
  const sent = { planKwh, actualKwh, dayCount: 30, completionRate: null, deviationKwh: actualKwh - planKwh };
  const received = { ...sent, planKwh: null, actualKwh: imported, deviationKwh: null };
  const row: PlanRow = {
    month,
    exportPlanVersion: 1,
    calendarDays: 30,
    metrics: { generation: sent, export: sent, import: received, auxiliary: received },
    analysis: { limitedDays: 0, curtailedKwh: 0, curtailedDays: 30, faultLossKwh: null, faultLossDays: 0 },
  };
  return {
    stationId: id,
    name: `虚构电站${id}`,
    capacityMW: 5,
    owner: "虚构业主",
    grid: { stationId: id, year: "2028", months: [row], total: row },
    statistics: {
      approvedMW: 6,
      connectedMW: 5,
      province: null,
      projectId: "sample",
      project: "虚构项目部",
      zeroDays: { [month]: 0 },
      external: { [month]: { kwh: 12000, days: 30 } },
    },
  };
}

test("虚构电量月年报按列显示计划和实绩，保留个位 kWh 及汇总格式", () => {
  const stations = [site("甲", 320000, 123450, 1001), site("乙", 320001, 123451, 1000)];
  const monthly = productionRows(stations, month, false, 0, false);
  assert.deepEqual(monthly.lines[0].cells.slice(4, 6), ["32.000", "12.3450"]);
  assert.equal(monthly.lines[1].cells[4], "32.0001");

  const annual = productionRows(stations, month, true, 0, false);
  assert.deepEqual(annual.lines[0].cells.slice(5, 9), ["32.00", "12.345", "38.58", "0.1001"]);
  assert.deepEqual(annual.lines[2].cells.slice(5, 9), ["32.0001", "12.3451", "38.58", "0.100"]);
  assert.deepEqual(annual.lines[1].cells.slice(4, 7), ["小计", "32.00", "12.3450"]);
  assert.deepEqual(annual.lines.at(-1)?.cells.slice(5, 7), ["64.0001", "24.6901"]);
  const csv = decodeURIComponent(statisticsCsv(month, annual, "虚构年度明细").split(",")[1]);
  assert.ok(csv.includes('"32.0001","12.3451","38.58","0.100"'));
});

test("虚构电量月分析只给指定电量列补足五位，实报零与缺报分开", () => {
  const table = analysisRows([site("甲", 320001, 123451, 1000)], month);
  assert.deepEqual(table.lines[0].cells.slice(1, 7), ["32.00010", "12.34510", "0.00000", "0.00", null, "1.20000"]);
  const csv = decodeURIComponent(statisticsCsv(month, table, "虚构月分析").split(",")[1]);
  assert.ok(csv.includes('"32.00010","12.34510","0.00000","0.00",,"1.20000"'));
});

test("虚构两站的上下网读数汇总到年报、月分析和导出后仍保留十分位", () => {
  const stations = [site("甲", 1, 0.1, 0.4), site("乙", 1, 0.2, 0.3)];
  const annual = productionRows(stations, month, true, 0, false);
  assert.deepEqual(annual.lines.at(-1)?.cells.slice(5, 9), ["0.0002", "0.00003", "15.00", "0.00007"]);
  const analysis = analysisRows(stations, month);
  assert.deepEqual(analysis.lines[0].cells.slice(1, 3), ["0.00020", "0.00003"]);
  const csv = decodeURIComponent(statisticsCsv(month, annual, "虚构年度明细").split(",")[1]);
  assert.ok(csv.includes('"0.0002","0.00003","15.00","0.00007"'));
});
