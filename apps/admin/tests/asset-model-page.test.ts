import type { ModelSetting } from "../src/app/dashboard/_components/asset-model";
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
