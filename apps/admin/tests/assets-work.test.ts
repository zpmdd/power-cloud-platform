import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { AreaFrames, areaOutlines, buildAreaFrames } from "../src/app/dashboard/assets/area-frames";
import { type Area, type Asset, pointFromPercent, positionDraft } from "../src/app/dashboard/assets/assets";
import { findPlantNode, nodeDevices, plantNodes } from "../src/app/dashboard/assets/plant-nodes";
import { initialDisplay, PositionEditor, StationGrid } from "../src/app/dashboard/assets/position-editor";
import assert from "node:assert/strict";
import test from "node:test";

const boost: Area = { id: "S1-A2", name: "升压区", deviceIds: ["S1-D5", "S1-D6"], deviceCount: 2, children: [] };
const yard: Area = {
  id: "S1-A1",
  name: "发电区",
  deviceIds: [],
  deviceCount: 0,
  children: [{ id: "S1-A11", name: "一号方阵", deviceIds: [], deviceCount: 0, children: [] }],
};
const root: Area = { id: "S1", name: "虚构示例站", deviceIds: [], deviceCount: 2, children: [yard, boost] };
const first: Asset = {
  stationId: root.id,
  areaId: boost.id,
  areaPath: [root.id, boost.id],
  areaName: boost.name,
  id: "S1-D5",
  name: "虚构箱变",
  type: "箱变",
  model: "虚构型号甲",
  manufacturer: "虚构厂商",
  attachmentId: "demo",
  status: "normal",
  componentCount: 0,
  locked: false,
  marked: true,
  version: 1,
  updatedAt: null,
  position: { x: 0.66, y: 0.28 },
};
const second: Asset = {
  ...first,
  id: "S1-D6",
  name: "虚构主变",
  type: "主变",
  model: "虚构型号乙",
  position: { x: 0.86, y: 0.28 },
};
const devices = [first, second];

test("虚构厂站按登记电压分组，展开厂区可找到原方阵", () => {
  const registered: Asset[] = devices.map((row, index) => ({
    ...row,
    plantAssignment: { version: 1, target: { kind: "primary", voltageKv: index ? "110" : "35" } },
  }));
  const nodes = plantNodes(root, registered);
  assert.deepEqual(
    nodes.map((node) => node.name),
    ["升压站", "厂区", "送出线路"],
  );
  const primary = nodes[0].children[0];
  assert.deepEqual(
    primary.children.map((node) => node.name),
    ["110 kV 设备", "35 kV 设备", "站用电系统"],
  );
  assert.deepEqual(nodeDevices(devices, primary.children[0]), [second]);
  assert.deepEqual(nodeDevices(devices, primary.children[1]), [first]);
  assert.equal(findPlantNode(nodes, "S1-A11")?.name, "一号方阵");
});

test("虚构站内点位按百分比回填，移动点位后原区域多边形保持不变", () => {
  const draft = positionDraft(first.position);
  assert.equal(draft.x, "66");
  const position = pointFromPercent("67.25", draft.y, draft.reference);
  assert.deepEqual(position, { x: 0.6725, y: 0.28 });
  const updated = [{ ...first, position }, second];
  const original = buildAreaFrames(root, boost, devices, devices, true)?.[0];
  assert.ok(original?.polygon);
  assert.equal(buildAreaFrames(root, boost, updated, updated, true)?.[0].polygon, original.polygon);
});

test("虚构站图层用预设轮廓显示区域名，地理位置和标注共用只读工具", () => {
  const outlines = areaOutlines(root);
  const labels = renderToStaticMarkup(
    createElement(AreaFrames, { frames: outlines, focus: "", size: { width: 900, height: 480 }, points: [] }),
  );
  assert.match(labels, /发电区/);
  assert.match(labels, /一号方阵/);
  assert.match(labels, /升压区/);
  for (const mode of ["map", "positions"] as const) {
    const html = renderToStaticMarkup(
      createElement(StationGrid, {
        mode,
        stationId: root.id,
        outlines,
        display: initialDisplay,
        update: () => undefined,
      }),
    );
    assert.match(html, /站内示意图 · S1 · 全站/);
    assert.doesNotMatch(html, /虚构站内示意图/);
    assert.match(html, /放大示意图/);
    const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    assert.ok(buttons.some((button) => button.includes("隐藏区域") && !button.includes('disabled=""')));
    assert.ok(buttons.some((button) => button.includes("隐藏设备") && button.includes('disabled=""')));
    assert.ok(buttons.some((button) => button.includes("定位设备") && button.includes('disabled=""')));
    assert.ok(html.includes(outlines[0].polygon));
    assert.doesNotMatch(html, /data-device-id|无已标注点|台设备|台账详情|选择本机底图/);
  }
});

test("虚构站图层同时展示定位目标、附近设备与独立区域图例", () => {
  const idle = () => undefined;
  const html = renderToStaticMarkup(
    createElement(PositionEditor, {
      mode: "map",
      illustrated: true,
      root,
      areaId: root.id,
      asset: second,
      devices,
      positions: { data: devices, reload: idle },
      display: { ...initialDisplay, zoom: 200 },
      select: idle,
      update: idle,
      open: idle,
      switchMap: idle,
      refresh: idle,
      reportEdit: idle,
    }),
  );
  assert.match(html, /虚构主变/);
  assert.match(html, /虚构箱变/);
  assert.match(html, /一号方阵/);
  assert.ok(html.includes(areaOutlines(root)[0].polygon));
  assert.match(html, /区域标注（含下级）/);
  assert.match(html, /aria-label="点击网格读取相对位置，按回车读取中心点"[^>]*cursor-grab!/);
});
