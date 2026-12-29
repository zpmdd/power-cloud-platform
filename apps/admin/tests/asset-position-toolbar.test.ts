import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { buildAreaFrames } from "../src/app/dashboard/assets/area-frames";
import { type Asset, pointFromPercent, positionDraft } from "../src/app/dashboard/assets/assets";
import { initialDisplay, StationGrid } from "../src/app/dashboard/assets/position-editor";
import assert from "node:assert/strict";
import test from "node:test";

const root = { id: "demo-site", name: "虚构电站", children: [], deviceCount: 1 };
const asset: Asset = {
  stationId: root.id,
  id: "demo-unit",
  name: "虚构设备",
  type: "逆变器",
  status: "normal",
  model: "虚构型号",
  manufacturer: "虚构厂商",
  attachmentId: "demo",
  componentCount: 0,
  areaId: root.id,
  areaName: root.name,
  areaPath: [root.id],
  version: 3,
  position: { x: 0.25, y: 0.45 },
  marked: true,
  locked: false,
  updatedAt: null,
};
const idle = () => undefined;
const grid = {
  mode: "positions" as const,
  root,
  selectedArea: root,
  frames: buildAreaFrames(root, root, [asset], [asset]),
  asset,
  devices: [asset],
  display: initialDisplay,
  select: idle,
  update: idle,
};

test("虚构单台图面显示当前设备、编辑目标和原值时的保存状态", () => {
  const html = renderToStaticMarkup(
    createElement(StationGrid, {
      ...grid,
      editor: { focus: idle, saving: false },
      clear: { checked: false, choose: idle },
    }),
  );
  assert.match(html, /id="asset-position-current"[^>]*>当前设备　虚构设备 · demo-unit · V3/);
  assert.match(html, /aria-label="编辑标注 虚构设备 · demo-unit"[^>]*aria-controls="asset-position-x"/);
  assert.match(html, /aria-label="清除图面标注 demo-unit"/);
  assert.match(html, /aria-label="保存标注 虚构设备 · demo-unit"[^>]*disabled=""/);
});

test("虚构单台的百分比草稿与图面定位、可用保存指向同一台", () => {
  const draft = positionDraft(asset.position);
  const preview = pointFromPercent("31.5", draft.y, draft.reference);
  assert.ok(preview);
  const html = renderToStaticMarkup(
    createElement(StationGrid, { ...grid, preview, editor: { focus: idle, save: idle, saving: false } }),
  );
  assert.match(html, /预览 X 31.5% · Y 45%/);
  assert.match(html, /定位预览/);
  assert.match(html, /data-device-id="demo-unit" style="left:31.5%;top:45%"/);
  assert.match(html, /aria-label="保存标注 虚构设备 · demo-unit">/);
});
