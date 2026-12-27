import { type ManualRow, manualFields, matchesManual, validManual } from "../src/app/dashboard/devices/register-manual";
import { defaults, filterDevices, withCatalog } from "../src/app/dashboard/devices/register-rows";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "sample";
const connected = {
  id: "sample-device",
  stationId,
  name: "虚构设备甲",
  type: "主变",
  model: "虚构型号",
  status: "normal" as const,
};
const [device] = withCatalog(
  stationId,
  [connected],
  [{ ...connected, manufacturer: "虚构厂家", bayCode: "sample-bay" }],
  [{ ...connected, value: 20, unit: "MVA" }],
);

test("从虚构接入设备复制资料，按手工来源、运行状态与内部编号筛选回读档案", () => {
  const draft = manualFields({ copy: device });
  assert.deepEqual(draft, {
    name: connected.name,
    type: "主变",
    model: "虚构型号",
    manufacturer: "虚构厂家",
    rated: "20 MVA",
    quantity: null,
    runState: "未登记",
    assetCode: "",
    bayCode: "",
    organization: "",
  });
  const form = { ...draft, assetCode: "SAMPLE-A", bayCode: "sample-b", quantity: 2, runState: "在运" as const };
  const saved: ManualRow = {
    ...form,
    stationId,
    id: `M-${"a".repeat(32)}`,
    version: 1,
    source: "manual",
    at: "2026-01-01T10:00:00+08:00",
    role: "operator",
  };
  assert.ok(validManual(saved, stationId) && matchesManual(saved, form));
  const rows = [device, saved];
  assert.deepEqual(
    filterDevices(rows, { ...defaults, source: "manual", type: "主变", runState: "在运", query: "sample-a" }),
    [saved],
  );
  assert.deepEqual(filterDevices(rows, { ...defaults, status: "normal" }), [device]);
});

test("虚构手工档案修订保留登记值，复制另建仅带入可复用资料", () => {
  const row: ManualRow = {
    ...manualFields({ copy: device }),
    stationId,
    id: `M-${"b".repeat(32)}`,
    version: 2,
    source: "manual",
    at: "2026-01-02T10:00:00+08:00",
    role: "operator",
    assetCode: "SAMPLE-B",
    bayCode: "sample-b",
    quantity: 3,
    runState: "检修",
  };
  const edit = manualFields({ edit: row });
  assert.ok(matchesManual(row, edit));
  assert.deepEqual(manualFields({ copy: row }), { ...edit, assetCode: "", bayCode: "", runState: "未登记" });
});
