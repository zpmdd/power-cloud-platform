import {
  type ModelConfirmation,
  type ModelSetting,
  settingFor,
  validConfirmation,
} from "../src/app/dashboard/_components/asset-model";
import {
  confirmationReceived,
  type RegisterRow,
  registrationBlock,
  sameConfirmation,
} from "../src/app/dashboard/devices/registration";
import assert from "node:assert/strict";
import test from "node:test";

const station = "S1";
const model = "DEMO-03";
const at = "2027-01-06T10:01:00+08:00";
const device = { id: "S1-D3", model, type: "逆变器", manufacturer: "示例设备厂（虚构）" };
const setting: ModelSetting = {
  stationId: station,
  model,
  type: device.type,
  manufacturer: device.manufacturer,
  deviceIds: ["S1-D4", device.id],
  status: "enabled",
  version: 3,
  reason: "虚构核对",
  note: "",
  at,
  role: "operator",
};
const row: RegisterRow = {
  id: device.id,
  stationId: station,
  version: 1,
  assetCode: "DEMO-001",
  commissionedAt: null,
  registeredAt: "2026-12-01",
  organization: "虚构运维组",
  note: "",
};
const saved: ModelConfirmation = {
  model,
  type: device.type,
  manufacturer: device.manufacturer,
  settingVersion: 3,
  registerVersion: 2,
  at,
  role: "operator",
};
const confirmed = { ...row, version: 2, modelConfirmation: saved };

test("同码按站匹配，缺项、重复归属及不完整设置不提供选择", () => {
  const other = { ...setting, stationId: "S2", deviceIds: ["S2-D3"] };
  assert.equal(settingFor([other, setting], station, model), setting);
  assert.equal(settingFor([other], station, model), undefined);
  assert.equal(settingFor(undefined, station, model), undefined);
  assert.equal(settingFor([null], station, model), undefined);
  assert.equal(settingFor([setting, setting], station, model), undefined);
  assert.equal(settingFor([setting, { ...setting, model: "DEMO-04" }], station, model), undefined);
  for (const patch of [
    { deviceIds: [] },
    { deviceIds: [device.id, device.id] },
    { deviceIds: [" "] },
    { status: "missing" },
    { status: "pending" },
    { version: 0 },
    { version: -2 },
    { type: "" },
    { manufacturer: "" },
    { reason: "" },
    { at: "无效" },
    { role: "manager" },
    { role: null },
  ])
    assert.equal(settingFor([{ ...setting, ...patch } as ModelSetting], station, model), undefined);
});

test("从未设置、厂商冲突、已停用和现役信息不同均不可确认", () => {
  const fresh: ModelSetting = { ...setting, version: 0, status: "pending", role: null, note: "", reason: "", at: null };
  const conflict: ModelSetting = { ...fresh, status: "conflict", type: "", manufacturer: "" };
  for (const entry of [fresh, conflict, { ...setting, status: "disabled" as const }]) {
    assert.equal(settingFor([entry], station, model), entry);
    assert.ok(registrationBlock(row, device, entry));
  }
  for (const patch of [{ id: "S1-D4" }, { manufacturer: "" }, { type: "变压器" }, { model: "DEMO-04" }]) {
    assert.ok(registrationBlock(row, { ...device, ...patch }, setting));
  }
  assert.ok(registrationBlock({ ...row, stationId: "S2" }, device, setting));
  assert.ok(registrationBlock(row, device, { ...setting, deviceIds: ["S1-D4"] }));
  assert.equal(registrationBlock(row, device, setting), null);
});

test("原设置版本不能重复确认，停用保留原登记，新版启用后再逐台确认", () => {
  assert.ok(registrationBlock(confirmed, device, setting));
  const revised = { ...confirmed, version: 5 };
  assert.ok(registrationBlock(revised, device, { ...setting, status: "disabled", version: 4 }));
  assert.ok(registrationBlock(revised, device, { ...setting, version: 2 }));
  assert.equal(registrationBlock(revised, device, { ...setting, version: 5 }), null);
  assert.ok(
    registrationBlock({ ...revised, modelConfirmation: { ...saved, manufacturer: "其他虚构厂" } }, device, {
      ...setting,
      version: 5,
    }),
  );
});

test("核对确认回执的两版、现役资料、设备归属和全部原登记字段", () => {
  assert.equal(confirmationReceived(row, confirmed, setting), true);
  assert.equal(confirmationReceived(row, null, setting), false);
  for (const patch of [
    { stationId: "S2" },
    { id: "S1-D4" },
    { version: 3 },
    { registeredAt: null },
    { commissionedAt: "2028-02-29" },
    { assetCode: "DEMO-002" },
    { organization: "虚构乙组" },
    { note: "异常" },
    { modelConfirmation: undefined },
  ])
    assert.equal(confirmationReceived(row, { ...confirmed, ...patch }, setting), false);
  for (const patch of [
    { model: "DEMO-04" },
    { type: "变压器" },
    { manufacturer: "虚构乙厂" },
    { registerVersion: 1 },
    { settingVersion: 4 },
    { at: "无效" },
    { role: "reviewer" },
  ]) {
    const modelConfirmation = { ...saved, ...patch } as ModelConfirmation;
    assert.equal(confirmationReceived(row, { ...confirmed, modelConfirmation }, setting), false);
  }
});

test("普通台账修订和历史沿用原确认时间、角色及版号", () => {
  assert.equal(validConfirmation(saved, 1), false);
  assert.equal(validConfirmation(saved, 4), true);
  assert.equal(sameConfirmation(row, { ...row, version: 2 }), true);
  assert.equal(sameConfirmation(row, confirmed), false);
  assert.equal(sameConfirmation(confirmed, { ...confirmed, version: 4, note: "虚构普通修订" }), true);
  assert.equal(sameConfirmation(confirmed, { ...row, version: 4 }), false);
  assert.equal(
    sameConfirmation(confirmed, { ...confirmed, version: 4, modelConfirmation: { ...saved, registerVersion: 4 } }),
    false,
  );
});
