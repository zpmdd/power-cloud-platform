import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { assetDevicePage } from "../src/app/dashboard/assets/asset-device-page";
import { DeviceTable } from "../src/app/dashboard/assets/asset-tables";
import type { Asset } from "../src/app/dashboard/assets/assets";
import assert from "node:assert/strict";
import test from "node:test";

function sample(count: number, stationId = "sample-a"): Asset[] {
  return Array.from({ length: count }, (_, i) => ({
    stationId,
    id: `${stationId}-${i + 1}`,
    name: `虚构设备 ${i + 1}`,
    type: "逆变器",
    model: "虚构型号",
    manufacturer: "虚构厂家",
    status: i === 2 ? "warning" : "normal",
    attachmentId: "sample",
    areaId: stationId,
    areaName: "虚构区域",
    areaPath: [stationId],
    componentCount: 2,
    marked: i !== 6 && i !== 7,
    position: i === 6 || i === 7 ? null : { x: 0.9, y: 0.76 },
    locked: false,
    version: 1,
    updatedAt: null,
  }));
}

function render(devices: Asset[]) {
  return renderToStaticMarkup(
    createElement(DeviceTable, {
      devices,
      classes: [],
      open: assert.fail,
      binding: assert.fail,
      onMap: assert.fail,
      locate: assert.fail,
    }),
  );
}

test("空结果与短清单不显示分页，超过二十台只挂载第一页", () => {
  for (const count of [0, 8, 20, 21, 32, 302, 1002]) {
    const html = render(sample(count));
    assert.equal(html.includes("没有符合筛选条件的设备"), count === 0);
    assert.equal(html.includes('aria-label="设备清单分页"'), count > 20);
    assert.equal(html.match(/<tr>/g)?.length ?? 0, count ? Math.min(count, 20) + 1 : 0);
    assert.equal(html.match(/<option /g)?.length ?? 0, count > 20 ? Math.ceil(count / 20) : 0);
    if (count > 20) {
      assert.match(html, /aria-label="设备清单页码"/);
      assert.ok(html.includes(`第 1–20 台，共 ${count} 台`));
      assert.ok(!html.includes("sample-a-21"));
    }
  }
});

test("从首到末按服务原序覆盖全部设备，整页和不足一页的末页均可直接选择", () => {
  for (const [count, pages, tail] of [
    [8, 1, 8],
    [32, 2, 12],
    [40, 2, 20],
    [302, 16, 2],
    [1002, 51, 2],
  ]) {
    const devices = sample(count);
    const original = [...devices];
    const collected: Asset[] = [];
    for (let page = 1; page <= pages; page++) {
      const result = assetDevicePage(devices, { devices, page });
      assert.equal(result.pages, pages);
      assert.equal(result.current, page);
      assert.equal(result.start, collected.length);
      assert.equal(result.rows.length, page === pages ? tail : 20);
      collected.push(...result.rows);
    }
    assert.deepEqual(collected, original);
    assert.deepEqual(devices, original);
    assert.equal(assetDevicePage(devices, { devices, page: pages + 1 }).rows.at(-1), original.at(-1));
  }
});

test("末页切换等长列表、站点、告警、未标注、末项搜索或无结果，不沿用旧页", () => {
  const devices = sample(1002);
  const selected = { devices, page: 51 };
  const last = devices[1001];
  assert.equal(assetDevicePage(devices, selected).rows[1], last);
  for (const result of [
    [...devices].reverse(),
    sample(1002, "sample-b"),
    devices.filter((row) => row.status === "warning"),
    devices.filter((row) => !row.marked),
    devices.filter((row) => row.id === last.id),
    [],
  ]) {
    const next = assetDevicePage(result, selected);
    assert.equal(next.current, 1);
    assert.deepEqual(next.rows, result.slice(0, 20));
  }
  assert.equal(devices.length, 1002);
  assert.equal(devices.filter((row) => row.status === "warning").length, 1);
  assert.equal(devices.filter((row) => !row.marked).length, 2);
});
