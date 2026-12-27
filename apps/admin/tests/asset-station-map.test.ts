import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { pickedPoint, siteFrame } from "../src/app/dashboard/assets/asset-map";
import type { Asset } from "../src/app/dashboard/assets/assets";
import { initialDisplay, StationGrid } from "../src/app/dashboard/assets/position-editor";
import { stationMap } from "../src/app/dashboard/work/station-map";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构站的站域等比入框，放大滚动后从图内读回同一设备的相对位置", () => {
  const map = stationMap("S1");
  assert.ok(map);
  assert.deepEqual(siteFrame(map, 100), {
    width: "min(100cqw, 160cqh)",
    height: "min(62.5cqw, 100cqh)",
    imageSize: "125% 140%",
    imagePosition: "50% 50%",
  });
  const { site } = map;
  const box = { left: -120, top: -80, width: site.width, height: site.height };
  assert.deepEqual(pickedPoint(box, box.left + 456 - site.x, box.top + 420 - site.y), { x: 0.16, y: 0.22 });
});

test("虚构站地理位置和标注图共用同一站域、站界、相对比例尺和选中点", () => {
  const map = stationMap("S1");
  assert.ok(map);
  const root = { id: map.stationId, name: "虚构光伏站", children: [], deviceCount: 1 };
  const asset: Asset = {
    stationId: root.id,
    id: "S1-D1",
    name: "虚构逆变器",
    type: "逆变器",
    model: "虚构型号",
    manufacturer: "虚构厂商",
    status: "normal",
    componentCount: 0,
    attachmentId: "demo",
    areaId: root.id,
    areaName: root.name,
    areaPath: [root.id],
    marked: true,
    locked: false,
    position: { x: 0.16, y: 0.22 },
    version: 1,
    updatedAt: null,
  };
  for (const mode of ["map", "positions"] as const) {
    for (const image of [undefined, map.url] as const) {
      const html = renderToStaticMarkup(
        createElement(StationGrid, {
          mode,
          illustrated: true,
          siteLayer: { map, image, center: { current: null } },
          root,
          selectedArea: root,
          frames: [],
          asset,
          devices: [asset],
          display: { ...initialDisplay, zoom: 200 },
          select: () => undefined,
          update: () => undefined,
        }),
      );
      assert.equal(html.includes(map.url), Boolean(image));
      assert.match(html, image ? /本机虚构三维演示.*无地理配准/ : /站内网格示意/);
      assert.match(html, /width:min\(200cqw, 320cqh\);height:min\(125cqw, 200cqh\)/);
      assert.match(html, /125% 140%;background-position:0 0, 0 0, 50% 50%/);
      assert.match(html, /场站边界由 P1 至 P6/);
      assert.match(html, /相对比例尺/);
      assert.match(html, /aria-pressed="true"[^>]*data-device-id="S1-D1"[^>]*style="left:16%;top:22%"/);
    }
  }
});
