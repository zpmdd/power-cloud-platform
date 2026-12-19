import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ScreenLink, screenHref } from "../src/app/dashboard/_components/screen-link";
import assert from "node:assert/strict";
import test from "node:test";

const site = { id: "S2", name: "示例站（虚构）" };
const device = { id: "S2-D5", name: "示例箱变（虚构）", stationId: "S2" };
const props = { role: "manager" as const, site, month: "2026-11" };

test("只有管理者可打开大屏，账号模式须同启账号屏，演示地址固定", () => {
  for (const role of ["operator", "reviewer"] as const) {
    for (const local of [true, false]) {
      assert.equal(screenHref({ ...props, role, device }, local, true), null);
      assert.equal(screenHref({ ...props, role }, local, false), null);
    }
    assert.equal(renderToStaticMarkup(createElement(ScreenLink, { ...props, role })), "");
  }
  assert.equal(screenHref(props, true, false), null);
  assert.equal(screenHref({ ...props, device }, true, false), null);
  assert.equal(screenHref(props, false, true), "http://127.0.0.1:5173/?station=S2&month=2026-11");
  assert.equal(screenHref(props, true, true), "http://127.0.0.1:3102/?station=S2&month=2026-11");
});

test("账号大屏单独登录，定位只传站月与本站完整编号，不携带名称或附加参数", () => {
  assert.equal(
    screenHref({ ...props, device }, true, true),
    "http://127.0.0.1:3102/?station=S2&month=2026-11&device=S2-D5",
  );
  const special = { ...device, id: "S2-D&slot=3#1" };
  const url = new URL(screenHref({ ...props, device: special }, true, true) ?? "");
  assert.equal(url.hash, "");
  assert.deepEqual(Array.from(url.searchParams), [
    ["station", "S2"],
    ["month", "2026-11"],
    ["device", special.id],
  ]);
  for (const candidate of [
    { ...device, stationId: "S1" },
    { ...device, id: "S1-D5" },
    { ...device, id: "S2-" },
    { ...device, id: "S2- D5" },
  ]) {
    assert.equal(screenHref({ ...props, device: candidate }, true, true), null);
  }
  for (const month of ["2026-00", "2026-13", "2026-11&station=S1"]) {
    assert.equal(screenHref({ ...props, month, device }, true, true), null);
  }
});
