import { type ManualRow, manualFields } from "../src/app/dashboard/devices/register-manual";
import {
  consumeDeviceId,
  copySource,
  defaults,
  filterDevices,
  withCatalog,
} from "../src/app/dashboard/devices/register-rows";
import type { RegisterRow } from "../src/app/dashboard/devices/registration";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "sample";
const rows = withCatalog(
  stationId,
  Array.from({ length: 12 }, (_, index) => ({
    stationId,
    id: `sample-${index + 1}`,
    name: "虚构同名设备",
    type: "主变",
    model: "虚构型号",
    status: "normal" as const,
  })),
);

test("本站同名设备按链接完整编号在分页前定位，消费参数后可继续原筛选", () => {
  const devices = [...rows.slice(1), rows[0]];
  const params = new URLSearchParams({ deviceId: "sample-1" });
  const filters = { ...defaults, query: "sample-1" };
  const target = consumeDeviceId(params);
  assert.deepEqual(filterDevices(devices, filters, undefined, target), [rows[0]]);
  assert.equal(params.toString(), "");
  assert.deepEqual(
    filterDevices(devices, filters).map((row) => row.id),
    ["sample-10", "sample-11", "sample-12", "sample-1"],
  );
});

test("复制虚构接入设备按点击行取运维单位，只预填可复用字段", () => {
  const records = new Map<string, RegisterRow>();
  for (const row of rows.slice(0, 2)) {
    records.set(row.id, {
      stationId,
      id: row.id,
      version: 1,
      assetCode: `asset-${row.id}`,
      organization: `虚构单位-${row.id}`,
      commissionedAt: null,
      registeredAt: null,
      note: "",
    });
  }
  const source = copySource(rows[1], records);
  assert.equal(source.id, rows[1].id);
  const draft = manualFields({ copy: source });
  assert.equal(draft.organization, "虚构单位-sample-2");
  assert.equal(draft.assetCode, "");
  assert.equal(draft.model, rows[1].model);
});

test("复制虚构手工档案保留容量和台数，重新登记编号、间隔及运行状态", () => {
  const row: ManualRow = {
    ...manualFields({ copy: rows[0] }),
    source: "manual",
    stationId,
    id: `M-${"a".repeat(32)}`,
    version: 2,
    role: "operator",
    at: "2026-01-01T08:00:00+08:00",
    assetCode: "SAMPLE-A",
    bayCode: "BAY-A",
    rated: "15 MVA",
    quantity: 2,
    runState: "在运",
  };
  const draft = manualFields({ copy: copySource(row) });
  assert.deepEqual(draft, { ...manualFields({ edit: row }), assetCode: "", bayCode: "", runState: "未登记" });
  assert.equal(row.assetCode, "SAMPLE-A");
});
