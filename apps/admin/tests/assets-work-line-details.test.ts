import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { type DetailTarget, detailTabId, rememberDeviceTab } from "../src/app/dashboard/assets/device-tabs";
import { LineProfile } from "../src/app/dashboard/assets/plant-line-details";
import { type LineRecord, lineRows } from "../src/app/dashboard/assets/plant-lines";
import { targetKey } from "../src/app/dashboard/assets/plant-nodes";
import assert from "node:assert/strict";
import test from "node:test";

const line = { stationId: "虚构站", kind: "outgoing", lineName: "虚构甲线" } as const;
const profile = {
  bayCode: "虚构间隔",
  name: "虚构甲线本体",
  type: "虚构线路",
  model: "虚构型号",
  manufacturer: "虚构厂家",
  runState: "在运",
} as const;

test("同站两台虚构设备和送出线路各保留一签，重选同名线路仍指向本体", () => {
  function tab(target: DetailTarget) {
    return { id: detailTabId(target), target, button: null };
  }
  const devices = [tab({ kind: "device", id: line.lineName }), tab({ kind: "device", id: "虚构乙设备" })];
  const outgoing = tab({ kind: "line", line });
  const tabs = rememberDeviceTab(devices, outgoing);
  assert.deepEqual(rememberDeviceTab(tabs, tab({ kind: "line", line: { ...line } })), [...devices, outgoing]);
  assert.deepEqual(
    tabs.filter((item) => item.id !== outgoing.id),
    devices,
  );
});

test("送出线路按本体档案顺序列出十行独立参数，保留原文和七列", () => {
  const names = [
    "线路类型",
    "接线方式",
    "线路电压等级（千伏）",
    "线径大小",
    "导线的种类",
    "杆塔类型",
    "杆塔基数",
    "电缆",
    "线路长度（公里）",
    "线路地形地貌",
  ];
  const lineParameters = names.map((name, index) => ({ name, value: `虚构原文  0${index}.00` }));
  const node = {
    key: targetKey(line),
    areaId: line.stationId,
    name: line.lineName,
    preset: line,
    members: [line.lineName],
    children: [],
  };
  const rows = lineRows(node, line.stationId, [
    { ...line, kind: "collector", version: 1, profile: { ...profile, name: "虚构集电本体" } },
    { ...line, version: 2, profile: { ...profile, lineParameters } },
  ]);
  assert.ok(rows?.length);
  const html = renderToStaticMarkup(createElement(LineProfile, { stationName: line.stationId, row: rows[0].row }));
  assert.match(html, /虚构甲线本体.*设备部件.*<table/);
  assert.deepEqual(
    Array.from(html.matchAll(/<th>(.*?)<\/th>/g), (match) => match[1]),
    ["序号", "部件/参数名称", "部件型号/参数值", "类别", "数量", "计量单位", "生产厂家"],
  );
  assert.deepEqual(
    Array.from(html.matchAll(/<td[^>]*>(.*?)<\/td>/g), (match) => match[1]),
    lineParameters.flatMap(({ name, value }, index) => [String(index + 1), name, value, "参数", "—", "—", "—"]),
  );
});

test("虚构旧档保留站名与六项登记值并提示未提供参数", () => {
  const row: LineRecord = { ...line, version: 1, profile };
  const html = renderToStaticMarkup(createElement(LineProfile, { stationName: line.stationId, row }));
  for (const value of [line.stationId, ...Object.values(profile)]) assert.ok(html.includes(`>${value}</dd>`));
  assert.match(html, /本体档案未提供线路参数。.*暂无数据/);
});
