import { capacityText, connectedOperating } from "../src/app/dashboard/devices/register-operating";
import { defaults, filterDevices, withCatalog } from "../src/app/dashboard/devices/register-rows";
import type { RegisterRow } from "../src/app/dashboard/devices/registration";
import assert from "node:assert/strict";
import test from "node:test";

const device = {
  stationId: "sample",
  id: "device-a",
  type: "主变",
  model: "虚构型号",
  name: "虚构设备甲",
  status: "warning" as const,
};
const rating = { ...device, value: 20, unit: "MVA" };
const old: RegisterRow = {
  stationId: device.stationId,
  id: device.id,
  version: 1,
  assetCode: "SAMPLE-A",
  commissionedAt: "2025-05-01",
  registeredAt: null,
  organization: "虚构单位",
  note: "",
};

test("接入设备优先显示台账容量和数量，运行状态与告警可同时筛选", () => {
  const row: RegisterRow = { ...old, version: 2, operating: { rated: "25 MVA", quantity: 2, runState: "在运" } };
  const records = new Map([[row.id, row]]);
  const rows = withCatalog(row.stationId, [device], [], [rating], records);
  const [selected] = filterDevices(
    rows,
    { ...defaults, source: "connected", runState: "在运", status: "warning" },
    records,
  );
  assert.equal(selected.id, device.id);
  assert.equal(capacityText(selected), "25 MVA / 2 台");
  assert.equal(capacityText(connectedOperating(row, "20 MVA")), capacityText(selected));
});

test("旧台账保留型号参考容量，投运日期与告警不代填登记状态", () => {
  const [row] = withCatalog(device.stationId, [device], [], [rating], new Map([[old.id, old]]));
  assert.equal(capacityText(row), "20 MVA（型号）");
  assert.equal(row.runState, "未登记");
  assert.equal(row.quantity, null);
  assert.equal(old.operating, undefined);
});
