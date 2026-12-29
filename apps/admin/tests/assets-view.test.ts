import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { BusinessContext } from "../src/app/dashboard/_components/workspace/business-view";
import { PartTable } from "../src/app/dashboard/assets/asset-tables";
import { assetsViewFor, isStationView, recordsPath, stationViews } from "../src/app/dashboard/assets/assets-view";
import assert from "node:assert/strict";
import test from "node:test";

test("设备入口按业务定位，选站看图，选区域查设备，原入口保留清单", () => {
  assert.equal(assetsViewFor(), "devices");
  assert.equal(assetsViewFor("operations"), "geography");
  assert.equal(assetsViewFor("operations", false), "devices");
  assert.equal(assetsViewFor("models"), "models");
  assert.equal(assetsViewFor("classifications"), "classifications");
  assert.equal(assetsViewFor("positions"), "positions");
  assert.equal(assetsViewFor("positions", false), "devices");
  assert.equal(assetsViewFor("asset-statistics"), "stats");
});

test("站内五项顺序及年度清单使用站内记录的业务口径", () => {
  assert.deepEqual(
    stationViews.map(([, title]) => title),
    ["地理位置", "基础数据", "年度生产任务", "年度巡检任务", "缺陷记录"],
  );
  assert.ok(stationViews.every(([key]) => isStationView(key)));
  assert.equal(recordsPath("production", "2026"), "production/tasks?year=2026");
  assert.equal(recordsPath("inspections", "2026"), "inspections?year=2026");
  assert.equal(recordsPath("defects", "2026"), "defects");
});

test("运维中心设备部件按行显示序号并保留部件编号和型号", () => {
  const parts = [
    { id: "虚构部件一", deviceId: "虚构设备", name: "虚构开关", model: "虚构型号", serialNumber: "虚构序列号" },
    { id: "虚构部件二", deviceId: "虚构设备", name: "虚构仪表", model: "虚构型号乙", serialNumber: "虚构序列号乙" },
  ];
  const markup = renderToStaticMarkup(
    createElement(BusinessContext.Provider, { value: "operations" }, createElement(PartTable, { parts })),
  );
  const rows = Array.from(markup.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g), ([, row], index) => {
    const cells = [...row.matchAll(/<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/g)];
    const [, tag, attributes] = cells[0];
    assert.equal(tag, index === 0 ? "th" : "td");
    const classes = /\sclass="([^"]*)"/.exec(attributes)?.[1].split(/\s+/);
    assert.ok(classes?.includes("text-right"), `第 ${index + 1} 行序号列应右对齐`);
    return cells.map((cell) => cell[3].replace(/<[^>]+>/g, " ").trim());
  });
  assert.deepEqual(rows, [
    ["序号", "部件 / 编号", "部件型号", "序列号"],
    ...parts.map((part, i) => [String(i + 1), `${part.name} ${part.id}`, part.model, part.serialNumber]),
  ]);
});
