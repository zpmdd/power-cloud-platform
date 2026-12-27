import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { emptyFilters, type ManualModules } from "../src/app/dashboard/assets/assets";
import {
  comparisonCSV,
  comparisonTable,
  manualModuleSummary,
  type StationStats,
} from "../src/app/dashboard/assets/comparison";
import { ModuleCounts } from "../src/app/dashboard/assets/station-comparison";
import assert from "node:assert/strict";
import test from "node:test";

function station(id: string, manualModules?: ManualModules): StationStats {
  return {
    stationId: id,
    stationName: `虚构电站${id}`,
    owner: "虚构业主",
    energyType: "光伏",
    capacityMW: 7,
    total: 3,
    componentCount: 8,
    marked: 1,
    unmarked: 2,
    locked: 0,
    byStatus: { normal: 3, warning: 0 },
    byType: { 组件: 2, 逆变器: 1 },
    byModel: {},
    byArea: {},
    manualModules,
  };
}

const first = station("甲", { records: 2, recorded: 2, quantity: 70 });

test("虚构两站手工数量单独汇总，接入行和部件列保持原数", () => {
  const second = station("乙", { records: 1, recorded: 1, quantity: 30 });
  const table = comparisonTable([first, second], [], true);
  assert.equal(table.headers[11], "组件");
  assert.equal(table.footer[11], 4);
  assert.equal(table.footer[table.headers.indexOf("部件 (件)")], 16);
  const summary = manualModuleSummary(table, emptyFilters);
  assert.deepEqual(summary?.footer, { records: 3, recorded: 3, quantity: 100 });
  const csv = comparisonCSV(table, emptyFilters);
  assert.match(csv, /"组件（接入行数）"/);
  assert.match(csv, /"组件手工登记数量","组件登记覆盖（已填行数）","组件登记覆盖（台账行数）"/);
  assert.ok(csv.includes(',70,2,2,"全部设备"'));
  assert.ok(csv.endsWith(',100,3,3,"全部设备"\r\n'));
});

test("虚构手工台账按已填行数展示登记进度，数量未齐时仅合计覆盖行数", () => {
  const second = station("乙", { records: 3, recorded: 1, quantity: null });
  const table = comparisonTable([first, second], [], true);
  const summary = manualModuleSummary(table, emptyFilters);
  assert.ok(summary);
  assert.deepEqual(summary.footer, { records: 5, recorded: 3, quantity: null });
  const html = renderToStaticMarkup(createElement(ModuleCounts, { connected: "2", manual: summary.body[1] }));
  assert.match(html, /接入 2 行.*手工登记数量 —.*已填 1 \/ 3 行/);
  assert.ok(comparisonCSV(table, emptyFilters).endsWith(',"",3,5,"全部设备"\r\n'));
});

test("虚构站点仅在整站台账展示手工数，普通对照和设备筛选沿用原列", () => {
  const sites = [first, station("乙")];
  const table = comparisonTable(sites, [], true);
  assert.equal(manualModuleSummary(table, emptyFilters)?.footer, null);
  const filters = { ...emptyFilters, type: "组件" };
  assert.equal(manualModuleSummary(table, filters), undefined);
  assert.doesNotMatch(comparisonCSV(table, filters), /手工登记/);
  assert.doesNotMatch(comparisonCSV(comparisonTable(sites, ["组件"]), emptyFilters), /手工登记/);
});
