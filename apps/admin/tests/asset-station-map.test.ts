import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { buildAreaFrames } from "../src/app/dashboard/assets/area-frames";
import { pickedPoint, siteFrame } from "../src/app/dashboard/assets/asset-map";
import type { Asset } from "../src/app/dashboard/assets/assets";
import { initialDisplay, StationGrid } from "../src/app/dashboard/assets/position-editor";
import { type StationMap, stationMap } from "../src/app/dashboard/work/station-map";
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

test("虚构站地理位置和标注图先显示站界与选中点，铺图后共用同一站域和相对比例尺", () => {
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
  const layer = { map, center: { current: null }, setDrawn: () => undefined };
  for (const mode of ["map", "positions"] as const) {
    const grid = { mode, display: { ...initialDisplay, zoom: 200 }, update: () => undefined };
    const plan = renderToStaticMarkup(
      createElement(StationGrid, {
        ...grid,
        stationId: root.id,
        siteLayer: { ...layer, image: map.url, drawn: undefined },
      }),
    );
    assert.match(plan, /场站边界由 P1 至 P6/);
    assert.ok(!plan.includes(map.url));
    const renderGrid = (devices: Asset[], drawn: StationMap | undefined, image: StationMap["url"] | undefined) => {
      const area = { ...root, deviceCount: devices.length };
      return renderToStaticMarkup(
        createElement(StationGrid, {
          ...grid,
          illustrated: true,
          siteLayer: { ...layer, image, drawn },
          root: area,
          selectedArea: area,
          frames: buildAreaFrames(area, area, devices, devices, true),
          asset: devices[0],
          devices,
          select: () => undefined,
        }),
      );
    };
    // 静态渲染分别传入点位层首次提交前后和底图解码中的状态。
    for (const [drawn, image, visible] of [
      [undefined, map.url, false],
      [map, undefined, false],
      [map, map.url, true],
    ] as const) {
      const html = renderGrid([asset], drawn, image);
      assert.equal(html.includes(map.url), visible);
      assert.match(html, visible ? /站内三维示意/ : /站内网格示意/);
      assert.match(html, /相对位置，无地理配准/);
      assert.match(html, /width:min\(200cqw, 320cqh\);height:min\(125cqw, 200cqh\)/);
      assert.match(html, /125% 140%;background-position:0 0, 0 0, 50% 50%/);
      assert.match(html, /场站边界由 P1 至 P6/);
      assert.match(html, /相对比例尺/);
      assert.match(html, /aria-pressed="true"[^>]*data-device-id="S1-D1"[^>]*style="left:16%;top:22%"/);
    }
    const empty = renderGrid([], map, map.url);
    assert.match(empty, /当前筛选范围内没有可显示的设备标记/);
    assert.ok(empty.includes(map.url));
  }
});
