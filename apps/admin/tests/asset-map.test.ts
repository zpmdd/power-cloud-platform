import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { buildAreaFrames, validPositions } from "../src/app/dashboard/assets/area-frames";
import {
  boundaryRelation,
  frameView,
  markerGroups,
  pickedPoint,
  stationOutline,
} from "../src/app/dashboard/assets/asset-map";
import { ReferenceKey, ReferenceLayer } from "../src/app/dashboard/assets/asset-map-layer";
import {
  type Area,
  type Asset,
  asPercent,
  pointFromPercent,
  positionDraft,
  positionLabel,
  savePosition,
} from "../src/app/dashboard/assets/assets";
import { focusMapDevice, GroupMembers, groupOffset } from "../src/app/dashboard/assets/map-groups";
import { initialDisplay, PositionEditor } from "../src/app/dashboard/assets/position-editor";
import { Dialog } from "../src/components/ui/dialog";
import assert from "node:assert/strict";
import test from "node:test";

const area: Area = { id: "S1-A11", name: "虚构方阵", deviceIds: ["S1-D1"], children: [], deviceCount: 1 };
const root: Area = { id: "S1", name: "虚构站", children: [area], deviceCount: 1 };
const asset: Asset = {
  stationId: root.id,
  areaId: area.id,
  areaName: area.name,
  areaPath: [root.id, area.id],
  id: "S1-D1",
  name: "虚构设备",
  type: "逆变器",
  model: "DEMO",
  manufacturer: "虚构厂商",
  attachmentId: "demo",
  status: "normal",
  componentCount: 0,
  version: 3,
  updatedAt: null,
  locked: false,
  marked: true,
  position: { x: 0.16, y: 0.22 },
};

test("地图只为本次选中的设备回焦，按最近边缘滚动", (t) => {
  const pin = { dataset: { deviceId: "S1-D1" }, focus: t.mock.fn(), scrollIntoView: t.mock.fn() };
  const panel = { querySelector: () => pin } as unknown as Element;
  focusMapDevice(panel, "S2-D1");
  assert.equal(pin.focus.mock.callCount(), 0);
  assert.equal(pin.scrollIntoView.mock.callCount(), 0);
  focusMapDevice(panel, "S1-D1");
  assert.deepEqual(pin.focus.mock.calls[0].arguments, [{ preventScroll: true }]);
  assert.deepEqual(pin.scrollIntoView.mock.calls[0].arguments, [{ block: "nearest", inline: "nearest" }]);
});

test("虚构场站各有独立闭合的边界，未知站点不借用其他站图层", () => {
  const first = stationOutline("S1");
  const second = stationOutline("S2");
  assert.ok(first && second);
  assert.equal(stationOutline("未知站"), undefined);
  assert.notDeepEqual(first, second);
  assert.deepEqual(
    first.map(({ x, y }) => [asPercent(x), asPercent(y)]),
    [
      ["5", "10"],
      ["80", "10"],
      ["95", "25"],
      ["95", "90"],
      ["20", "90"],
      ["5", "75"],
    ],
  );
  for (const polygon of [first, second]) {
    assert.equal(new Set(polygon.map((p) => p.label)).size, 6);
    for (const [i, a] of polygon.entries()) {
      const b = polygon[(i + 1) % polygon.length];
      assert.equal(boundaryRelation(polygon, a), "边界上");
      assert.equal(boundaryRelation(polygon, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), "边界上");
    }
    assert.equal(boundaryRelation(polygon, { x: 0.5, y: 0.5 }), "界内");
    assert.equal(boundaryRelation(polygon, { x: 0, y: 0 }), "界外");
  }
  assert.equal(boundaryRelation(first, { x: 0.87, y: 0.17 }), "边界上");
  assert.equal(boundaryRelation(first, { x: 0.87, y: 0.169 }), "界外");
  assert.equal(boundaryRelation(first, { x: 0.87, y: 0.171 }), "界内");
  assert.equal(boundaryRelation(second, first[0]), "界外");
});

test("区域框随保存记录变化，边界、控制点和独立显隐在筛选、移动及清除后不变", () => {
  const points = stationOutline("S1");
  const render = (boundary: boolean, controls: boolean) =>
    renderToStaticMarkup(
      createElement(ReferenceLayer, { points: stationOutline("S1"), boundary, controls, locate: () => undefined }),
    );
  const initial = render(true, true);
  assert.match(initial, /points="5,10 80,10 95,25 95,90 20,90 5,75"/);
  assert.doesNotMatch(render(false, true), /<polygon/);
  assert.doesNotMatch(render(true, false), /定位控制点/);
  assert.equal(render(false, false), "");
  const original = buildAreaFrames(root, root, [asset], [asset]);
  assert.ok(original?.[0].bounds);
  assert.deepEqual(buildAreaFrames(root, root, [asset], []), original);
  const moved = { ...asset, version: 4, position: { x: 1, y: 0 } };
  const bounds = buildAreaFrames(root, root, [moved], [moved])?.[0].bounds;
  assert.deepEqual(bounds, { left: 0.92, right: 1, top: 0, bottom: 0.08 });
  assert.notDeepEqual(bounds, original[0].bounds);
  const cleared = { ...moved, version: 5, position: null, marked: false };
  assert.equal(buildAreaFrames(root, root, [cleared], [cleared])?.[0].bounds, undefined);
  assert.equal(render(true, true), initial);
  assert.equal(stationOutline("S1"), points);
});

test("窄屏、放大和滚动按整个图面取点，一格始终等于当前图宽的十分之一", () => {
  for (const width of [140, 216, 780]) {
    for (const zoom of [1, 1.5, 2, 2.5, 3]) {
      const box = { left: 24 - width / 2, top: -140, width: width * zoom, height: 182 * zoom };
      assert.deepEqual(pickedPoint(box, box.left + box.width * 0.375, box.top + box.height * 0.625), {
        x: 0.375,
        y: 0.625,
      });
      assert.deepEqual(pickedPoint(box, box.left - 1, box.top + box.height + 1), { x: 0, y: 1 });
      const key = renderToStaticMarkup(
        createElement(ReferenceKey, {
          boundary: true,
          controls: true,
          gridWidth: box.width,
          points: stationOutline("S1"),
          locate: () => undefined,
          clear: () => undefined,
        }),
      );
      assert.ok(key.includes(`width:${box.width / 10}px`));
    }
  }
  assert.equal(pickedPoint({ width: 0, height: 1, left: 0, top: 0 }, 0, 0), undefined);
  assert.equal(pickedPoint({ width: 1, height: 1, left: 0, top: 0 }, Number.NaN, 1), undefined);
  assert.deepEqual(frameView({ left: 0.25, right: 0.75, top: 0, bottom: 0.25 }), {
    point: { x: 0.5, y: 0.125 },
    zoom: 200,
  });
  assert.equal(frameView({ left: 0, right: 0.12, top: 0.88, bottom: 1 }).zoom, 300);
});

test("保留旧区域树能力，错站、错设备、错版、错锁、越界或空标注锁定均不混画", () => {
  assert.ok(validPositions(root, { ...area, deviceIds: undefined }, [asset]));
  assert.equal(validPositions(root, root, [null]), false);
  assert.equal(validPositions(root, root, [asset, asset]), false);
  for (const change of [
    { id: "S1-D2" },
    { stationId: "S2" },
    { version: 0 },
    { areaId: "S2-A11" },
    { position: { x: 1.1, y: 0 } },
    { position: { x: 0, y: Number.NaN } },
    { position: null },
    { position: null, marked: false, locked: true },
  ]) {
    assert.equal(validPositions(root, area, [{ ...asset, ...change }]), false);
  }
  for (const change of [{ stationId: "S2" }, { version: 4 }, { locked: true }, { position: { x: 0.2, y: 0.3 } }]) {
    assert.equal(buildAreaFrames(root, area, [asset], [{ ...asset, ...change }]), undefined);
  }
});

test("修改一轴不舍入另一轴，按原百分比撤销可回到已保存精度", () => {
  const saved = { x: 0.9999999999, y: 0.12345678912 };
  assert.deepEqual(pointFromPercent("20", asPercent(saved.y), saved), { x: 0.2, y: saved.y });
  assert.deepEqual(pointFromPercent("100", "10", saved), { x: saved.x, y: 0.1 });
  assert.deepEqual(pointFromPercent(asPercent(saved.x), asPercent(saved.y), saved), saved);
  assert.equal(positionLabel({ ...asset, position: { x: 0, y: 1 } }), "X 0% · Y 100%");
  assert.equal(pointFromPercent("-1", "10", saved), null);
});

test("控制点和图面选点完整替换显示相同的旧轴，手工改轴和撤销保留各自的精度", () => {
  const points = stationOutline(root.id);
  assert.ok(points);
  const read = ({ x, y, reference }: ReturnType<typeof positionDraft>) => pointFromPercent(x, y, reference);
  const picked = positionDraft(points[0]);
  for (const y of [0.22555555555, 0.099999997]) {
    const saved = { x: 0.049999997, y };
    const initial = positionDraft(saved);
    assert.equal(initial.x, picked.x);
    if (y === 0.099999997) assert.equal(initial.y, picked.y);
    assert.deepEqual(read({ ...initial, y: "32.75" }), { x: saved.x, y: 0.3275 });
    const point = read(picked);
    assert.ok(point);
    assert.deepEqual(point, { x: 0.05, y: 0.1 });
    assert.equal(boundaryRelation(points, saved), "界外");
    assert.equal(boundaryRelation(points, point), "边界上");
    assert.deepEqual(read({ ...picked, y: "32.75" }), { x: 0.05, y: 0.3275 });
    assert.deepEqual(read(initial), saved);
  }
  const clicked = pickedPoint({ left: -80, top: -160, width: 800, height: 800 }, 220, 340);
  assert.ok(clicked);
  const old = positionDraft({ x: 0.374999997, y: 0.12 });
  const next = positionDraft(clicked);
  assert.equal(old.x, next.x);
  assert.deepEqual(read(next), { x: 0.375, y: 0.625 });
});

test("虚构窄图的候选位置都受限时，组数字仍避开当前设备和控制点中心", () => {
  const controls = stationOutline("S1");
  assert.ok(controls);
  for (const [width, height, x, y, pinX, pinY] of [
    [129, 180, 0.5, 0.25, 0.522, 0.269],
    [129, 180, 0.5, 0.75, 0.501, 0.749],
    [199, 180, 0.75, 0.25, 0.774, 0.269],
    [199, 180, 0.75, 0.25, 0.753, 0.269],
    [368, 330, 5 / 6, 1 / 6, 0.837, 0.173],
  ]) {
    const pin = Object.freeze({ x: pinX, y: pinY });
    const [dx, dy] = groupOffset({ x, y }, { width, height }, [pin, ...controls]);
    const left = x * width + dx;
    const top = y * height + dy;
    assert.ok(Math.abs(pinY * height - top) >= 26);
    for (const p of controls) assert.ok(Math.abs(p.x * width - left) > 10 || Math.abs(p.y * height - top) > 10);
  }
  const center = { x: 0.5, y: 0.5 };
  const size = { width: 773, height: 372 };
  assert.deepEqual(groupOffset(center, size, [...controls]), [0, 0]);
  assert.deepEqual(groupOffset(center, size, [center, ...controls]), [0, 30]);
});

test("虚构窄图的三位组数与长设备编号在聚焦时仍留出文字间距", () => {
  const controls = stationOutline("S1");
  assert.ok(controls);
  const height = 180;
  for (const [width, x, y, pinX, pinY] of [
    [325, 1 / 6, 0.75, 0.207, 0.629],
    [199, 0.25, 0.75, 0.333, 0.581],
    [199, 0.25, 0.75, 0.333, 0.605],
    [129, 0.5, 0.25, 0.375, 0.389],
  ]) {
    const pin = Object.freeze({ x: pinX, y: pinY });
    const [dx, dy] = groupOffset({ x, y }, { width, height }, [pin, ...controls]);
    // 按钮半高 14px、光环 4px，再为对侧文字留出半行。
    assert.ok(Math.abs((pin.y - y) * height - dy) >= 25 || Math.abs((pin.x - x) * width - dx) >= 60);
  }
});

test("虚构千点按图面分组，缩放后每台仍唯一，边界和同址保留原值，筛选后恢复单台", () => {
  const markers = Array.from({ length: 1000 }, (_, index) => {
    const point = index < 2 ? { x: 0.05, y: 0.1 } : { x: (index % 40) / 39, y: Math.floor(index / 40) / 24 };
    return {
      item: { ...asset, id: `S1-M${index + 1}`, position: point },
      point,
      control: index < 2 ? "P1" : undefined,
    };
  });
  const size = { width: 773, height: 372 };
  const groups = markerGroups(markers, size);
  assert.ok(groups);
  assert.equal(groups.length, 32);
  assert.equal(groups[0].members[1], markers[1]);
  assert.equal(groups.at(-1)?.members.at(-1), markers.at(-1));
  const zoomed = markerGroups(markers, { width: 1546, height: 744 });
  assert.ok(zoomed && zoomed.length > groups.length);
  for (const cells of [groups, zoomed, markerGroups(markers, { width: 160, height: 200 })]) {
    assert.ok(cells);
    const all = cells.flatMap((group) => group.members);
    assert.equal(all.length, 1000);
    assert.deepEqual(new Set(all), new Set(markers));
  }
  assert.equal(markerGroups(markers.slice(-1), size), undefined);
  assert.equal(markerGroups(markers.slice(0, 6), { width: 140, height: 160 }), undefined);
  assert.equal(markerGroups(markers.slice(0, 30), size), undefined);
  assert.ok(markerGroups(markers.slice(0, 30), { width: 200, height: 180 }));
  const members = renderToStaticMarkup(
    createElement(
      Dialog,
      null,
      createElement(GroupMembers, {
        members: groups[0].members,
        selected: markers[0].item.id,
        locate: () => undefined,
      }),
    ),
  );
  assert.match(members, /S1-M1 · 虚构设备 · 当前/);
  assert.match(members, /S1-M2 · 虚构设备/);
  assert.equal(members.match(/与 P1 同址/g)?.length, 2);
  assert.equal(members.match(/虚构设备/g)?.length, 8);
  assert.match(members, /<button[^>]*aria-disabled="true"[^>]*>上一页<\/button>/);
  assert.match(members, /<button[^>]*aria-disabled="false"[^>]*>下一页<\/button>/);
  assert.doesNotMatch(members, /<button[^>]* disabled=[^>]*>(上一页|下一页)/);
});

test("虚构地图只配对同站同址的可见标记，保留各设备与控制点的独立入口", () => {
  const noop = () => undefined;
  const p1 = { x: 0.05, y: 0.1 };
  function render(
    positions: NonNullable<Asset["position"]>[],
    display: Partial<typeof initialDisplay> = {},
    sid = "S1",
    selected = 0,
    onlySelected = false,
  ) {
    const devices: Asset[] = positions.map((position, i) => ({
      ...asset,
      id: `${sid}-D${i + 1}`,
      stationId: sid,
      areaId: sid,
      areaPath: [sid],
      position,
      locked: i === 1,
      status: i === 2 ? "warning" : "normal",
    }));
    return renderToStaticMarkup(
      createElement(PositionEditor, {
        mode: "map",
        root: { id: sid, name: "虚构站", children: [], deviceCount: devices.length },
        areaId: sid,
        asset: devices[selected],
        devices: onlySelected ? [devices[selected]] : devices,
        positions: { data: devices, reload: noop },
        display: { ...initialDisplay, ...display },
        select: noop,
        update: noop,
        open: noop,
        switchMap: noop,
        refresh: noop,
        reportEdit: noop,
      }),
    );
  }

  const dense = Array.from({ length: 1000 }, () => p1);
  const full = render(dense, {}, "S1", 999);
  assert.match(full, /data-marker-count="1000"/);
  assert.match(full, /告警 1 台 · 含与 P1 同址的设备/);
  assert.match(full, /data-device-id="S1-D1000" data-position-version="3" style="left:5%;top:10%">D1000<span[^>]*>P1/);
  assert.equal(full.match(/data-device-id=/g)?.length, 1);
  assert.match(full, /data-navbar-style=sticky[^"]*scroll-mt-/);
  assert.doesNotMatch(full, /标记重叠|重叠设备/);
  assert.doesNotMatch(render(dense, { markers: false }), /data-marker-count|data-device-id/);
  assert.doesNotMatch(render(dense, { controls: false }), /同址|定位控制点/);
  const filtered = render(dense, {}, "S1", 999, true);
  assert.doesNotMatch(filtered, /data-marker-count|data-device-id="S1-D1"/);
  assert.match(filtered, /aria-pressed="true"[^>]*data-device-id="S1-D1000" data-position-version="3"/);
  assert.match(filtered, /S1-D1000 · 与 P1 同址/);

  const shared = render([p1, p1, { x: 0.8, y: 0.1 }], { boundary: false, areas: false, zoom: 200 });
  assert.match(
    shared,
    /data-device-id="S1-D1" data-position-version="3" style="left:5%;top:10%">D1<span[^>]*>P1<\/span>/,
  );
  assert.match(shared, /aria-label="定位控制点 P1，X 5% · Y 10%"[^>]*style="left:5%;top:10%"/);
  assert.match(shared, /<button[^>]*>P1 \(5, 10\)<\/button>/);
  assert.match(shared, /<button[^>]*aria-pressed="true"[^>]*>S1-D1 · 与 P1 同址<\/button>/);
  assert.match(shared, /<button[^>]*aria-pressed="false"[^>]*>S1-D2 · 与 P1 同址<svg[^>]*aria-label="已锁定"/);
  assert.match(shared, /S1-D3 · 与 P2 同址/);

  const hidden = render([p1], { markers: false });
  assert.match(hidden, /定位控制点 P1/);
  assert.doesNotMatch(hidden, /同址|data-device-id/);
  const noControls = render([p1], { controls: false });
  assert.match(noControls, /data-device-id="S1-D1"/);
  assert.doesNotMatch(noControls, /同址|定位控制点/);
  for (const near of [
    { ...p1, x: 0.049999997 },
    { ...p1, y: 0.099999997 },
  ]) {
    assert.equal(positionLabel({ ...asset, position: near }), "X 5% · Y 10%");
    assert.doesNotMatch(render([near]), /同址/);
  }
  assert.doesNotMatch(render([p1], {}, "S2"), /同址/);
  assert.match(render([{ x: 0.1, y: 0.2 }], {}, "S2"), /S2-D1 · 与 P1 同址/);
});

test("区域显隐不影响两份位置核对，错版、错锁、错坐标和读取失败时没有旧标记和编辑入口", () => {
  const noop = () => undefined;
  const render = (mode: "map" | "positions", areas: boolean, data?: Asset[], error?: string) =>
    renderToStaticMarkup(
      createElement(PositionEditor, {
        mode,
        root,
        areaId: root.id,
        asset,
        devices: [asset],
        positions: { data, error, reload: noop },
        display: { ...initialDisplay, areas },
        select: noop,
        update: noop,
        open: noop,
        switchMap: noop,
        refresh: noop,
        reportEdit: noop,
      }),
    );
  const stale =
    /data-device-id=|已保存 V|当前位置|asset-position-[xy]|保存位置|锁定位置|解锁位置|清除标注|用此点预览|点击网格预览/;
  for (const [areas, toggle] of [
    [true, /隐藏区域/],
    [false, /显示区域/],
  ] as const) {
    for (const mode of ["map", "positions"] as const) {
      for (const change of [
        { version: 4 },
        { locked: true },
        { position: { x: 0.159999997, y: 0.22 } },
        { position: { x: 0.16, y: 0.219999997 } },
        { version: 5, position: { x: 0.61, y: 0.32 }, locked: true },
      ]) {
        const html = render(mode, areas, [{ ...asset, ...change }]);
        assert.match(html, /区域与已保存点位不一致/);
        assert.match(html, /重试/);
        assert.match(html, toggle);
        assert.doesNotMatch(html, stale);
      }
      const pending = render(mode, areas);
      assert.match(pending, /正在加载/);
      assert.doesNotMatch(pending, stale);
      const failed = render(mode, areas, undefined, "区域点位读取失败");
      assert.match(failed, /区域点位读取失败/);
      assert.doesNotMatch(failed, stale);
    }
    const verified = render("map", areas, [{ ...asset }]);
    assert.match(verified, /data-device-id="S1-D1"/);
    assert.match(verified, /data-position-version="3"/);
    assert.doesNotMatch(verified, /区域与已保存点位不一致/);
  }
});

test("位置写入仅限运行员，锁定时禁止移动与清除，回执须同站、同设备、同区域及新版本", async (t) => {
  const signal = new AbortController().signal;
  const change = { x: 0.05, y: 0.1 };
  const stored = { ...asset, version: 4, position: change };
  let result: Asset | null = stored;
  const request = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.ok(url.endsWith("/stations/S1/assets/S1-D1/position"));
    assert.equal(options.method, "PUT");
    assert.deepEqual(JSON.parse(String(options.body)), { ...change, version: asset.version });
    return Response.json(result);
  });
  for (const role of ["reviewer", "manager"] as const)
    await assert.rejects(savePosition(role, asset, change, signal), /只读/);
  const locked = { ...asset, locked: true };
  await assert.rejects(savePosition("operator", locked, change, signal), /锁定/);
  await assert.rejects(savePosition("operator", locked, { x: null, y: null }, signal), /锁定/);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await savePosition("operator", asset, change, signal), stored);
  for (const mismatch of [
    null,
    { ...stored, stationId: "S2" },
    { ...stored, id: "S1-D2" },
    { ...stored, version: 3 },
    { ...stored, position: asset.position },
    { ...stored, areaId: "S1-A12" },
    { ...stored, locked: true },
  ]) {
    result = mismatch;
    await assert.rejects(savePosition("operator", asset, change, signal), /重新加载/);
  }
});
