import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  changeManualState,
  type ManualRow,
  manualFields,
  matchesManual,
  validManual,
  validManualHistory,
  validStoppedOn,
} from "../src/app/dashboard/devices/register-manual";
import { ManualValues } from "../src/app/dashboard/devices/register-manual-details";
import { copySource, defaults, filterDevices, withCatalog } from "../src/app/dashboard/devices/register-rows";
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

test("虚构手工档案逐版展示停运日期，旧版缺日保留未记录，仅改日期计为修订", () => {
  const legacy: ManualRow = {
    ...manualFields({ copy: device }),
    stationId,
    id: `M-${"c".repeat(32)}`,
    source: "manual",
    role: "operator",
    assetCode: "SAMPLE-C",
    version: 1,
    at: "2024-03-02T10:00:00+08:00",
    runState: "停运",
  };
  const dated = { ...legacy, version: 2, at: "2024-03-03T10:00:00+08:00", stoppedOn: "2024-02-29" };
  const draft = manualFields({ edit: dated });
  assert.equal(draft.stoppedOn, "2024-02-29");
  const revised = { ...draft, stoppedOn: "2024-03-01" };
  assert.equal(matchesManual(dated, revised), false);
  const current = { ...dated, ...revised, version: 3, at: "2024-03-04T10:00:00+08:00" };
  assert.ok(matchesManual(current, revised));
  assert.ok(validManualHistory([current, dated, legacy], current));
  const fields = renderToStaticMarkup(createElement(ManualValues, { row: current, nameInTitle: true }));
  assert.ok(!fields.includes(current.name) && fields.includes(current.assetCode) && fields.includes("2024-03-01"));
  for (const [row, day] of [
    [current, "2024-03-01"],
    [dated, "2024-02-29"],
    [legacy, "未记录"],
  ] as const) {
    const html = renderToStaticMarkup(createElement(ManualValues, { row }));
    assert.ok(html.includes(row.name) && html.includes("停运日期") && html.includes(day));
  }
});

test("虚构手工档案转停运填日，恢复在运和复制新档各自清空停运日", () => {
  const running = { ...manualFields({ copy: device }), assetCode: "SAMPLE-D", runState: "在运" as const };
  const stopped = { ...changeManualState(running, "停运"), stoppedOn: "2026-04-01" };
  assert.ok(validStoppedOn(stopped.stoppedOn));
  assert.deepEqual(changeManualState(stopped, "在运"), running);
  const row: ManualRow = {
    ...stopped,
    stationId,
    id: `M-${"d".repeat(32)}`,
    source: "manual",
    role: "operator",
    version: 2,
    at: "2026-04-02T10:00:00+08:00",
  };
  assert.deepEqual(manualFields({ copy: copySource(row) }), manualFields({ copy: device }));
  assert.equal(manualFields({ edit: row }).stoppedOn, "2026-04-01");
});
