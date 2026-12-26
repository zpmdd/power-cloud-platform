import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { PartsList, PartTable } from "../src/app/dashboard/assets/asset-tables";
import type { Part } from "../src/app/dashboard/assets/assets";
import { MapDevicePicker } from "../src/app/dashboard/assets/map-device-picker";
import assert from "node:assert/strict";
import test from "node:test";

function sample(count: number): Part[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `sample-part-${i + 1}`,
    name: "虚构部件",
    model: "虚构型号",
    deviceId: `sample-device-${Math.floor(i / 2) + 1}`,
    serialNumber: `sample-serial-${i + 1}`,
  }));
}

test("部件台账按查询合计分页，短表不加控件，大表仅挂载本页的所属设备按钮", () => {
  for (const count of [0, 2, 20, 21, 40, 1006, 2004]) {
    const parts = sample(count);
    const html = renderToStaticMarkup(createElement(PartsList, { parts, open: assert.fail }));
    assert.ok(html.includes(`共 ${count} 件`));
    assert.equal(html.includes("没有符合条件的部件"), count === 0);
    assert.equal(html.includes('aria-label="部件台账分页"'), count > 20);
    assert.equal(html.match(/<option /g)?.length ?? 0, count > 20 ? Math.ceil(count / 20) : 0);
    assert.equal(html.match(/sample-device-/g)?.length ?? 0, Math.min(count, 20));
    assert.deepEqual(
      html.match(/sample-part-\d+/g) ?? [],
      parts.slice(0, 20).map((part) => part.id),
    );
    if (count > 20) {
      assert.ok(html.includes(`第 1–20 件，共 ${count} 件`));
      assert.match(html, /aria-label="部件台账页码"/);
    }
  }
});

test("设备详情仍显示这台设备全部部件，不带台账分页和所属设备入口", () => {
  const parts = sample(21).map((part) => ({ ...part, deviceId: "sample-device" }));
  const html = renderToStaticMarkup(createElement(PartTable, { parts }));
  assert.match(html, /sample-part-21/);
  assert.doesNotMatch(html, /所属设备|部件台账分页|<button/);
});

test("部件筛选可从全部设备开始，关闭时不挂载设备搜索列表", () => {
  const html = renderToStaticMarkup(
    createElement(MapDevicePicker, { label: "设备", allowAll: true, devices: [], select: assert.fail }),
  );
  assert.match(html, /全部设备/);
  assert.doesNotMatch(html, /data-device-picker|查找设备编号或名称|<option/);
});
