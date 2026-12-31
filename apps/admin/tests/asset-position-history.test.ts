import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { buildAreaFrames } from "../src/app/dashboard/assets/area-frames";
import { type Asset, matchesPositionClear, type PositionEntry } from "../src/app/dashboard/assets/assets";
import { ClearPositionPreview, initialDisplay, StationGrid } from "../src/app/dashboard/assets/position-editor";
import { PositionEntries, PositionHistoryHeader } from "../src/app/dashboard/assets/position-history";
import { Dialog } from "../src/components/ui/dialog";
import assert from "node:assert/strict";
import test from "node:test";

const area = { id: "demo-zone", name: "虚构分区", children: [], deviceCount: 1 };
const root = { id: "demo-site", name: "虚构电站", children: [area], deviceCount: 1 };
const asset: Asset = {
  stationId: root.id,
  areaId: area.id,
  areaName: area.name,
  areaPath: [root.id, area.id],
  id: "demo-unit",
  name: "虚构设备",
  type: "逆变器",
  model: "DEMO",
  manufacturer: "虚构厂商",
  attachmentId: "demo",
  status: "normal",
  componentCount: 0,
  version: 7,
  updatedAt: null,
  locked: false,
  marked: true,
  position: { x: 0.245, y: 0.41 },
};

test("图面工具和清除预览指明同一台虚构设备及原标注", () => {
  const idle = () => undefined;
  const grid = renderToStaticMarkup(
    createElement(StationGrid, {
      mode: "positions",
      root,
      selectedArea: root,
      asset,
      devices: [asset],
      frames: buildAreaFrames(root, root, [asset], [asset]),
      display: initialDisplay,
      select: idle,
      update: idle,
      clear: { checked: true, choose: idle, preview: idle },
    }),
  );
  assert.match(grid, /选中 demo-unit 的标注/);
  assert.match(grid, /aria-label="清除图面标注 demo-unit"/);
  const preview = renderToStaticMarkup(createElement(ClearPositionPreview, { stationName: root.name, asset }));
  assert.match(preview, /虚构电站 · demo-site/);
  assert.match(preview, /虚构分区 · demo-zone/);
  assert.match(preview, /虚构设备 · demo-unit/);
  assert.match(preview, /V7 · X 24.5% · Y 41% → 未标注/);
  assert.match(preview, /保留设备台账、归属、底图、区域、锁定状态、经纬度及投运资料/);
});

test("虚构标注履历在没有记录时也列出独立的站号和设备编号", () => {
  const history = renderToStaticMarkup(
    createElement(
      Dialog,
      null,
      createElement(PositionHistoryHeader, { station: root, asset }),
      createElement(PositionEntries, { rows: [] }),
    ),
  );
  assert.match(history, /标注变更履历.*虚构电站.*站号\s+demo-site.*虚构设备.*设备编号\s+demo-unit.*暂无标注变更记录/);
  for (const value of [root.name, root.id, asset.name, asset.id]) assert.equal(history.split(value).length, 2);
});

test("虚构设备从已有留版展示前后点、锁、版本和原因", () => {
  const entry: PositionEntry = {
    stationId: asset.stationId,
    deviceId: asset.id,
    deviceName: asset.name,
    areaId: asset.areaId,
    areaName: asset.areaName,
    beforeVersion: 7,
    version: 8,
    beforePosition: asset.position,
    position: null,
    beforeLocked: false,
    locked: false,
    action: "clear",
    role: "operator",
    at: "2026-11-18T11:05:00+08:00",
    reason: "虚构样例调整",
  };
  const saved = { ...asset, version: 8, marked: false, position: null, updatedAt: entry.at };
  assert.ok(matchesPositionClear(asset, saved, [entry], "虚构样例调整"));
  const history = renderToStaticMarkup(createElement(PositionEntries, { rows: [entry] }));
  assert.match(history, /清除标注 · V7 → V8/);
  assert.match(history, /X 24.5% · Y 41% · 未锁定/);
  assert.match(history, /未标注 · 未锁定/);
  assert.match(history, /虚构样例调整/);
  assert.match(history, /运行员 · 2026-11-18 11:05:00/);
});
