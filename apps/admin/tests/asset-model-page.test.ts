import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { ModelSetting } from "../src/app/dashboard/_components/asset-model";
import { searchDevicePage } from "../src/app/dashboard/assets/asset-device-page";
import type { Asset } from "../src/app/dashboard/assets/assets";
import { ModelDeviceList, matchModelDevices } from "../src/app/dashboard/assets/model-device-list";
import { linkedDevicePage, ModelLinkedDevices } from "../src/app/dashboard/assets/model-linked-devices";
import {
  registrationFor,
  settingChange,
  validSettingHistory,
  verifiedSetting,
} from "../src/app/dashboard/assets/model-registration";
import assert from "node:assert/strict";
import test from "node:test";

const pending: ModelSetting = {
  stationId: "sample-east",
  model: "虚构甲型",
  type: "逆变器",
  manufacturer: "虚构示例电气",
  deviceIds: ["sample-east-a", "sample-east-b"],
  status: "pending",
  version: 0,
  note: "",
  reason: "",
  at: null,
  role: null,
};
const { stationId, model, type, manufacturer } = pending;
const enabled: ModelSetting = {
  ...pending,
  status: "enabled",
  version: 1,
  note: "虚构备注",
  reason: "首次核对",
  at: "2026-04-01T11:00:00+08:00",
  role: "operator",
};

test("列表接受筛选命中的子集，详情按本站全量设备核对，忽略顺序", () => {
  const other = { ...enabled, stationId: "sample-west", deviceIds: ["sample-west-a"] };
  const rows = [other, pending];
  const partial = { ...pending, deviceIds: [pending.deviceIds[1]] };
  assert.equal(registrationFor(rows, stationId, partial, "filtered"), pending);
  assert.equal(registrationFor(rows, stationId, partial, "station"), undefined);
  assert.equal(
    registrationFor(rows, stationId, { ...pending, deviceIds: [...pending.deviceIds].reverse() }, "station"),
    pending,
  );
  assert.equal(registrationFor(rows, other.stationId, other, "station"), other);
  for (const deviceIds of [
    [],
    other.deviceIds,
    [...pending.deviceIds, ...other.deviceIds],
    ["sample-east-a", "sample-east-a"],
  ]) {
    assert.equal(registrationFor(rows, stationId, { ...pending, deviceIds }, "filtered"), undefined);
  }
});

test("旧服务、缺项、重名、站点或来源矛盾时不假定为未设置", () => {
  for (const rows of [
    undefined,
    [],
    [pending, pending],
    [pending, { ...pending, model: "虚构乙型" }],
    [{ ...pending, stationId: "sample-west" }],
    [{ ...pending, type: "其他" }],
    [{ ...pending, manufacturer: "另一示例" }],
  ]) {
    assert.equal(registrationFor(rows, stationId, pending, "station"), undefined);
  }
  const conflict: ModelSetting = { ...enabled, status: "conflict", type: "", manufacturer: "" };
  assert.equal(registrationFor([conflict], stationId, pending, "station"), conflict);
  assert.equal(settingChange(conflict, "enabled", "", "核对"), undefined);
});

test("首次需显式选择启停，后续允许仅改备注或仅改状态，原因不能替代实际修改", () => {
  assert.equal(settingChange(pending, undefined, "填写备注", "说明"), undefined);
  assert.deepEqual(settingChange(pending, "disabled", " ", "  先停用  "), {
    version: 0,
    type,
    manufacturer,
    enabled: false,
    note: "",
    reason: "先停用",
  });
  assert.equal(settingChange(enabled, "enabled", " 虚构备注 ", "补充说明"), undefined);
  assert.equal(settingChange(enabled, "disabled", enabled.note, " 	"), undefined);
  assert.equal(settingChange(enabled, "disabled", enabled.note, "停用")?.enabled, false);
  assert.deepEqual(settingChange(enabled, "enabled", "", "清空备注"), {
    version: 1,
    type,
    manufacturer,
    enabled: true,
    note: "",
    reason: "清空备注",
  });
});

test("备注、原因按去除首尾空白后的字符数限制", () => {
  const note = "🌿".repeat(300);
  const reason = "核".repeat(200);
  assert.equal(settingChange(pending, "enabled", ` ${note} `, ` ${reason} `)?.note, note);
  assert.equal(settingChange(pending, "enabled", `${note}字`, reason), undefined);
  assert.equal(settingChange(pending, "enabled", note, `${reason}字`), undefined);
});

test("启停回执逐项核对提交内容、下一版和全站关联，空回执不能视为成功", () => {
  const change = settingChange(pending, "enabled", enabled.note, enabled.reason);
  assert.ok(change);
  assert.equal(verifiedSetting(pending, change, enabled), enabled);
  assert.equal(verifiedSetting(pending, change, null), undefined);
  for (const patch of [
    { stationId: "sample-west" },
    { model: "虚构乙型" },
    { manufacturer: "另一厂家" },
    { type: "其他" },
    { deviceIds: ["sample-east-a"] },
    { version: 2 },
    { status: "disabled" as const },
    { note: "" },
    { reason: "另一原因" },
    { at: null },
    { role: null },
  ]) {
    assert.equal(verifiedSetting(pending, change, { ...enabled, ...patch }), undefined);
  }
});

test("历史逐版核本站同型号，保留每版当时的关联设备，拒绝错序、断版和重复", () => {
  const first = { ...enabled, deviceIds: ["sample-east-a", "sample-east-old"] };
  const second: ModelSetting = { ...enabled, version: 2, status: "disabled", reason: "停用核对" };
  assert.ok(validSettingHistory([], stationId, model));
  assert.ok(validSettingHistory([second, first], stationId, model));
  for (const rows of [
    [first, second],
    [second, second],
    [second],
    [pending],
    [second, { ...first, stationId: "sample-west" }],
    [second, { ...first, model: "虚构乙型" }],
    [second, { ...first, deviceIds: [] }],
  ]) {
    assert.equal(validSettingHistory(rows, stationId, model), false);
  }
});

function members(count: number): Asset[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `sample-east-${i + 1}`,
    name: i === 0 ? "" : `虚构设备 ${i + 1}`,
    stationId,
    model,
    type,
    manufacturer,
    status: "normal",
    attachmentId: "sample",
    areaId: "sample-area",
    areaName: "虚构区域",
    areaPath: [],
    componentCount: 0,
    marked: false,
    locked: i === count - 1,
    version: 1,
    position: null,
    updatedAt: null,
  }));
}

test("少量成员直接可见，千台型号行仅渲染前两台和完整清单入口", () => {
  for (const count of [1, 2, 3, 1002]) {
    const html = renderToStaticMarkup(createElement(ModelDeviceList, { members: members(count) }));
    assert.equal(html.match(/<li>/g)?.length, Math.min(count, 2));
    assert.ok(html.includes("未提供设备名称"));
    assert.equal(html.includes("虚构设备 2"), count >= 2);
    assert.equal(html.includes(`查看全部 ${count} 台设备 · ${model}`), count > 2);
    assert.ok(!html.includes("sample-east-3"));
  }
});

test("型号内翻阅保留筛选顺序和锁定设备，编号和名称可搜到末项", () => {
  const devices = members(1002);
  const all = searchDevicePage(devices, "", 1);
  assert.equal(all.total, 1002);
  assert.equal(all.pages, 51);
  assert.deepEqual(
    Array.from({ length: all.pages }, (_, i) => searchDevicePage(devices, " ", i + 1).rows).flat(),
    devices,
  );
  const last = devices.at(-1);
  assert.ok(last?.locked);
  for (const query of ["  SAMPLE-EAST-1002  ", "设备 1002"]) {
    const result = searchDevicePage(devices, query, 51);
    assert.equal(result.current, 1);
    assert.deepEqual(result.rows, [last]);
  }
  assert.deepEqual(searchDevicePage(devices, "无匹配", 1).rows, []);
  assert.equal(searchDevicePage(devices, "虚构设备", 51).rows.length, 1);
});

test("型号清单只接受本站筛选结果，按服务编号顺序展示，兼容旧版省略编号", () => {
  const devices = members(3);
  const row = { model, type, manufacturer, deviceCount: devices.length };
  const deviceIds = devices.map((d) => d.id).reverse();
  assert.deepEqual(matchModelDevices([{ ...row, deviceIds }], devices, stationId)?.[0].members, [...devices].reverse());
  assert.deepEqual(matchModelDevices([row], devices, stationId)?.[0].members, devices);
  assert.equal(matchModelDevices([row], devices, "sample-west"), undefined);
  assert.equal(matchModelDevices([{ ...row, deviceIds: deviceIds.slice(1) }], devices, stationId), undefined);
  assert.equal(
    matchModelDevices([{ ...row, deviceIds: deviceIds.map(() => deviceIds[0]) }], devices, stationId),
    undefined,
  );
});

test("型号详情少量编号直接进入台账，超出一页才显示内联搜索和页码", () => {
  for (const count of [1, 20, 21, 995]) {
    const ids = members(count).map((device) => device.id);
    const html = renderToStaticMarkup(createElement(ModelLinkedDevices, { ids, open: assert.fail }));
    assert.equal(html.match(/<button/g)?.length, Math.min(20, count));
    assert.equal(html.includes("搜索全站关联设备编号"), count > 20);
    assert.equal(html.includes("全站关联设备页码"), count > 20);
    assert.ok(html.includes("sample-east-1 · 查看台账"));
    assert.ok(!html.includes("sample-east-21"));
    assert.ok(!html.includes("虚构设备"));
  }
});

test("全站关联只在详情编号内查询，跨页按服务原序无遗漏，末页单台仍按完整匹配数统计", () => {
  const ids = ["sample-east-D1", ...Array.from({ length: 994 }, (_, i) => `sample-east-M${i + 7}`)];
  const all = linkedDevicePage(ids, " ", 1);
  assert.equal(all.total, 995);
  assert.equal(all.pages, 50);
  assert.deepEqual(Array.from({ length: all.pages }, (_, i) => linkedDevicePage(ids, "", i + 1).rows).flat(), ids);
  assert.deepEqual(linkedDevicePage(ids, "", 50).rows, ids.slice(980));
  assert.deepEqual(linkedDevicePage(ids, "  SAMPLE-east-m1000  ", 50).rows, ["sample-east-M1000"]);
  assert.deepEqual(linkedDevicePage(ids, "d1", 1).rows, ["sample-east-D1"]);
  for (const query of ["虚构设备", "sample-west-D1", "sample-east-old"]) {
    assert.deepEqual(linkedDevicePage(ids, query, 1).rows, []);
  }
  const last = linkedDevicePage(ids.slice(0, 21), "sample", 2);
  assert.equal(last.rows.length, 1);
  assert.equal(last.total, 21);
});
