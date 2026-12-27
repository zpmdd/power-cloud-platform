import { createElement, type PointerEvent } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Asset } from "../src/app/dashboard/assets/assets";
import { initialDisplay, PositionEditor } from "../src/app/dashboard/assets/position-editor";
import { matchesMapHeader, useMapPan } from "../src/app/dashboard/work/local-map";
import assert from "node:assert/strict";
import test from "node:test";

test("本机底图按声明类型核对虚构 PNG 和 JPEG 的文件头", async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const jpeg = new Uint8Array([255, 216, 255]);
  assert.ok(await matchesMapHeader(new Blob([png], { type: "image/png" })));
  assert.ok(await matchesMapHeader(new Blob([jpeg], { type: "image/jpeg" })));
});

test("虚构站的本机选图和已有设备标记、缩放同时可用", () => {
  const site = { id: "demo", name: "虚构演示站", deviceCount: 1, children: [] };
  const device: Asset = {
    stationId: site.id,
    id: "demo-a",
    name: "虚构逆变器",
    type: "逆变器",
    model: "虚构型号",
    manufacturer: "虚构厂商",
    attachmentId: "demo",
    status: "normal",
    componentCount: 0,
    areaId: site.id,
    areaName: site.name,
    areaPath: [site.id],
    marked: true,
    locked: false,
    position: { x: 0.4, y: 0.6 },
    version: 1,
    updatedAt: null,
  };
  const idle = () => undefined;
  const html = renderToStaticMarkup(
    createElement(PositionEditor, {
      mode: "map",
      illustrated: true,
      root: site,
      areaId: site.id,
      asset: device,
      devices: [device],
      positions: { data: [device], reload: idle },
      display: { ...initialDisplay, zoom: 200 },
      select: idle,
      update: idle,
      open: idle,
      switchMap: idle,
      refresh: idle,
      reportEdit: idle,
    }),
  );
  assert.match(html, /选择本机底图/);
  assert.match(html, /accept="image\/png,image\/jpeg"/);
  assert.match(html, /data-device-id="demo-a"/);
  assert.match(html, /当前缩放 200%/);
});

function View({ box, capture }: { box: HTMLElement; capture: (pan: ReturnType<typeof useMapPan>) => void }) {
  const pan = useMapPan({ current: box }, true);
  capture(pan);
  return null;
}

test("虚构图面拖动后视口同步移动并保留拖动识别", () => {
  const box = {
    scrollLeft: 80,
    scrollTop: 60,
    setPointerCapture(id: number) {
      assert.equal(id, 1);
    },
  } as HTMLDivElement;
  let pan: ReturnType<typeof useMapPan> | undefined;
  renderToStaticMarkup(
    createElement(View, {
      box,
      capture: (next) => {
        pan = next;
      },
    }),
  );
  assert.ok(pan);
  const start = {
    isPrimary: true,
    button: 0,
    pointerId: 1,
    clientX: 40,
    clientY: 30,
    currentTarget: box,
  } as PointerEvent<HTMLDivElement>;
  pan.events.onPointerDown(start);
  pan.events.onPointerMove({ ...start, clientX: 65, clientY: 15 });
  assert.equal(box.scrollLeft, 55);
  assert.equal(box.scrollTop, 75);
  assert.equal(pan.dragged.current, true);
  pan.events.onLostPointerCapture();
});
