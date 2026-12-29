import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RegisterCodes } from "../src/app/dashboard/devices/device-register";
import { RegisterFields } from "../src/app/dashboard/devices/register-details";
import {
  capacityText,
  connectedOperating,
  type Operating,
  operatingRevision,
  sameOperating,
  validOperating,
  validStoppedOn,
} from "../src/app/dashboard/devices/register-operating";
import { defaults, filterDevices, registrationFor, withCatalog } from "../src/app/dashboard/devices/register-rows";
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

test("虚构台账可按间隔编码和资产编号分别查找，两个编号各自保留标签和原值", () => {
  const bayCode = "EX-BAY-A2";
  const rows = withCatalog(device.stationId, [device], [{ ...device, bayCode }]);
  for (const assetCode of ["DEMO-EX-A2", "EXAMPLE-ASSET-2025-000000000000000002"]) {
    const records = new Map([[device.id, { ...old, assetCode }]]);
    for (const query of [bayCode, assetCode]) {
      assert.deepEqual(filterDevices(rows, { ...defaults, query }, records), rows);
    }
    const codes = createElement(RegisterCodes, {
      bayCode: rows[0].bayCode,
      registration: registrationFor(rows[0], records),
    });
    const html = renderToStaticMarkup(codes);
    const fields = Array.from(html.matchAll(/<d[td]\b[^>]*>([^<]*)<\/d[td]>/g), ([, text]) => text);
    assert.deepEqual(fields, ["设备间隔编码", bayCode, "资产编号", assetCode]);
  }
});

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

test("虚构接入台账仅改基础资料保留缺日旧版，补日和改日按版显示", () => {
  const legacy = { ...old, version: 2, operating: { rated: "20 MVA", quantity: 2, runState: "停运" as const } };
  assert.ok(validOperating(legacy.operating));
  assert.equal(operatingRevision(legacy.operating, { ...legacy.operating, stoppedOn: "" }), undefined);

  const dated = { ...legacy.operating, stoppedOn: "2028-02-29" };
  const corrected = { ...dated, stoppedOn: "2028-03-01" };
  assert.deepEqual(operatingRevision(legacy.operating, dated), dated);
  assert.deepEqual(operatingRevision(dated, corrected), corrected);
  const current = { ...legacy, version: 4, operating: corrected };
  const detail = renderToStaticMarkup(createElement(RegisterFields, { row: current, showStoppedOn: true }));
  assert.ok(detail.includes("停运日期") && detail.includes(corrected.stoppedOn));
  for (const [row, day] of [
    [current, corrected.stoppedOn],
    [{ ...legacy, version: 3, operating: dated }, dated.stoppedOn],
    [legacy, "未记录"],
  ] as const) {
    const html = renderToStaticMarkup(createElement(RegisterFields, { row, history: true }));
    assert.ok(html.includes("停运日期") && html.includes(day));
  }
});

test("虚构接入台账同版停运日随运行资料核对，恢复在运清除日期", () => {
  const running: Operating = { rated: "", quantity: 1, runState: "在运" };
  const stopped: Operating = { ...running, runState: "停运", stoppedOn: "2026-06-07" };
  assert.ok(validStoppedOn(stopped.stoppedOn) && validOperating(stopped));
  assert.ok(sameOperating(operatingRevision(running, stopped), { ...stopped }));
  assert.equal(operatingRevision(stopped, { ...stopped }), undefined);
  assert.deepEqual(operatingRevision(stopped, { ...stopped, runState: "在运" }), running);
});
