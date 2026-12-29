import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { emptyFilters, type ManualModules } from "../src/app/dashboard/assets/assets";
import {
  comparisonCSV,
  comparisonTable,
  manualModuleSummary,
  moduleColumns,
  type StationStats,
} from "../src/app/dashboard/assets/comparison";
import { ModuleCounts, StationStatusChart } from "../src/app/dashboard/assets/station-comparison";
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

test("虚构同名站按编号区分，状态图只统计站行，保留零告警", () => {
  const other = { ...station("乙"), stationName: first.stationName, byStatus: { normal: 2, warning: 1 } };
  const html = renderToStaticMarkup(createElement(StationStatusChart, { rows: [first, other] }));
  assert.match(html, /虚构电站甲 · 甲，正常 3 台，告警 0 台/);
  assert.match(html, /虚构电站甲 · 乙，正常 2 台，告警 1 台/);
  assert.equal(html.match(/<button\b/g)?.length, 2);
  assert.doesNotMatch(html, /合计|70 台/);
});

test("虚构整站无手工记录仍显示手工列，站行和合计均保留空数量", () => {
  const row = {
    ...station("甲", { records: 0, recorded: 0, quantity: null }),
    pvModuleCount: null,
    byType: { 逆变器: 3 },
  };
  const table = comparisonTable([row], [], true);
  const { headers, registrations, manual } = moduleColumns(table, emptyFilters);
  assert.deepEqual(headers.slice(11, 14), ["组件档案登记（块）", "组件（接入行数）", "组件手工登记数量"]);
  assert.ok(manual && registrations);
  for (const [cells, registration, reading] of [
    [table.body[0], registrations.body[0], manual.body[0]],
    [table.footer, registrations.footer, manual.footer],
  ] as const) {
    const connected = String(cells[table.headers.indexOf("组件")]);
    assert.equal(connected, "");
    const html = renderToStaticMarkup(createElement(ModuleCounts, { connected, registration, manual: reading }));
    assert.match(html, /手工登记数量 —.*无手工记录/);
    assert.doesNotMatch(html, /已填 0 \/ 0 行|接入 0 行/);
  }
  const csv = comparisonCSV(table, emptyFilters);
  assert.equal(csv.match(/"无手工记录","",0,0,"全部设备"/g)?.length, 2);
});

test("虚构整站手工数据未返回时不代填数量或覆盖，明确接入零行", () => {
  const row = { ...station("乙"), byType: { 逆变器: 3, 组件: 0 } };
  const table = comparisonTable([row], [], true);
  const { manual } = moduleColumns(table, emptyFilters);
  assert.ok(manual);
  assert.equal(manual.footer.label, "本次未返回");
  const connected = String(table.body[0][table.headers.indexOf("组件")]);
  const html = renderToStaticMarkup(createElement(ModuleCounts, { connected, manual: manual.body[0] }));
  assert.match(html, /接入 0 行.*手工登记数量 —.*本次未返回/);
  const csv = comparisonCSV(table, emptyFilters);
  assert.equal(csv.match(/"本次未返回","","","","全部设备"/g)?.length, 2);
});

test("虚构整站档案保留登记零，页面和 CSV 分列已填小计、接入行与手工数量", () => {
  const rows = [
    { ...first, pvModuleCount: 240 },
    { ...station("乙", first.manualModules), pvModuleCount: 0 },
    { ...station("丙", first.manualModules), pvModuleCount: null },
    station("丁", first.manualModules),
  ];
  const table = comparisonTable(rows, [], true);
  const { headers, registrations, manual } = moduleColumns(table, emptyFilters);
  assert.deepEqual(headers.slice(10, 14), ["逆变器", "组件档案登记（块）", "组件（接入行数）", "组件手工登记数量"]);
  assert.ok(registrations);
  assert.deepEqual(
    registrations.body.map((item) => item.blocks),
    [240, 0, null, null],
  );
  assert.deepEqual(registrations.footer, { blocks: 240, label: "已填小计 · 已登记 2 / 4 站" });
  const html = renderToStaticMarkup(
    createElement(ModuleCounts, { connected: "8", registration: registrations.footer, manual: manual?.footer }),
  );
  assert.match(html, />240<.*已填小计 · 已登记 2 \/ 4 站.*接入 8 行.*手工登记数量 280.*已填 8 \/ 8 行/);
  const csv = comparisonCSV(table, emptyFilters);
  assert.ok(csv.includes('"组件档案登记（块）","组件档案登记情况","组件（接入行数）"'));
  assert.ok(csv.includes(',0,"已登记",2,'));
  assert.ok(csv.includes(',"","未填报",2,'));
  assert.ok(csv.includes(',"","未返回",2,'));
  assert.ok(csv.includes(',240,"已填小计 · 已登记 2 / 4 站",8,'));
  assert.ok(csv.endsWith(',280,8,8,"全部设备"\r\n'));
});

test("虚构台账按设备类型筛选时组件只列接入行数", () => {
  const table = comparisonTable([{ ...first, pvModuleCount: 240 }], [], true);
  const filters = { ...emptyFilters, type: "组件" };
  const { headers } = moduleColumns(table, filters);
  assert.deepEqual(
    headers.filter((name) => name.includes("组件")),
    ["组件（接入行数）"],
  );
  const csv = comparisonCSV(table, filters);
  assert.ok(csv.includes('"组件（接入行数）"'));
  assert.doesNotMatch(csv, /档案登记|手工登记/);
});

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
  const { manual } = moduleColumns(table, emptyFilters);
  const html = renderToStaticMarkup(createElement(ModuleCounts, { connected: "2", manual: manual?.body[1] }));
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
