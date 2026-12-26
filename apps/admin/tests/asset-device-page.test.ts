import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { assetDevicePage, searchDevicePage } from "../src/app/dashboard/assets/asset-device-page";
import { DeviceTable } from "../src/app/dashboard/assets/asset-tables";
import type { Asset } from "../src/app/dashboard/assets/assets";
import { initialDisplay, PositionEditor } from "../src/app/dashboard/assets/position-editor";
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

test("地图选项覆盖筛选范围的每台设备，包括未标注、锁定、告警与末台", () => {
  for (const count of [6, 8, 20, 21, 30, 32, 300, 302, 1000, 1002]) {
    const devices = sample(count);
    devices[0].locked = true;
    const first = searchDevicePage(devices, "", 1);
    assert.equal(first.total, count);
    assert.equal(first.pages, Math.ceil(count / 20));
    assert(first.rows[0].locked);
    assert.equal(first.rows[2].status, "warning");
    assert.equal(first.rows.filter((item) => !item.marked).length, count === 6 ? 0 : 2);
    const collected = Array.from({ length: first.pages }, (_, i) => searchDevicePage(devices, "虚构设备", i + 1).rows);
    assert.deepEqual(collected.flat(), devices);
    const last = devices[count - 1];
    assert.deepEqual(searchDevicePage(devices, ` ${last.id.toUpperCase()} `, first.pages).rows, [last]);
    assert.equal(searchDevicePage(devices, last.name, 1).rows[0], last);
    assert.equal(searchDevicePage(devices, "不存在的虚构设备", 1).total, 0);
    assert.equal(searchDevicePage(sample(32, "sample-b"), last.id, 1).total, 0);
  }
});

test("少量地图设备沿用下拉，长表未打开时仅显示当前项，不渲染候选清单", () => {
  for (const count of [6, 8, 20, 21, 30, 32, 300, 302, 1000, 1002]) {
    const devices = sample(count);
    const asset = devices[0];
    const html = renderToStaticMarkup(
      createElement(PositionEditor, {
        mode: "map",
        root: { id: asset.stationId, name: "虚构站", deviceCount: count, children: [] },
        areaId: asset.stationId,
        asset,
        devices,
        positions: { data: devices, reload: assert.fail },
        display: { ...initialDisplay, markers: false },
        select: assert.fail,
        open: assert.fail,
        switchMap: assert.fail,
        refresh: assert.fail,
        reportEdit: assert.fail,
        update: () => assert.fail(),
      }),
    );
    assert.match(html, /aria-label="选择地图设备"/);
    assert.equal(html.includes('role="combobox"'), count <= 20);
    assert.equal(html.includes('aria-haspopup="dialog"'), count > 20);
    assert.doesNotMatch(html, /查找设备编号或名称|匹配设备页码|data-device-id=/);
    if (count > 20) {
      assert.ok(html.includes(asset.name));
      assert.ok(!html.includes(devices[count - 1].id));
    }
  }
});
