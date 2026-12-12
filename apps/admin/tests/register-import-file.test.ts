import type { Batch } from "../src/app/dashboard/devices/register-batches";
import {
  checkPreview,
  legacyPreview,
  matchesPreview,
  type Preview,
  readSample,
} from "../src/app/dashboard/devices/register-import-file";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

const signal = new AbortController().signal;
const station = "S1";

test("CSV 继续去掉 UTF-8 BOM，保留引号、跨行备注及前导零", async () => {
  const text = '虚构设备,版本,资产编号,投运日期,登记日期,运维单位,备注\r\nS1-D1,1,001,,,虚构,"甲\n乙"\r\n';
  const file = new File(["\uFEFF", text], "虚构台账.CSV");
  const source = await readSample(file, station, signal);
  assert.equal(source.path, "assets/register/import");
  assert.deepEqual(source.content, { csv: text });
  assert.equal(source.digest, createHash("sha256").update("S1\0").update(text).digest("hex"));
});

test("Excel 在前端不转为 CSV，保留整份原始字节，按站点和格式绑定摘要", async () => {
  // 前端只核对扩展名、文件头和传输，真实工作簿及单元格由服务读取。
  const bytes = new Uint8Array(256 * 1024);
  bytes.set([80, 75, 3, 4, 0, 255, 11]);
  bytes[bytes.length - 1] = 128;
  const file = new File([bytes], "虚构台账.XLSX");
  const source = await readSample(file, station, signal);
  assert.equal(source.path, "assets/register/import.xlsx");
  assert.deepEqual(source.content, { xlsx: Buffer.from(bytes).toString("base64") });
  assert.equal(source.digest, createHash("sha256").update("S1\0xlsx\0").update(bytes).digest("hex"));
  assert.notEqual((await readSample(file, "S2", signal)).digest, source.digest);
});

test("拒绝错误类型、空文件、超长、非 UTF-8 及已取消的读取", async () => {
  for (const file of [
    new File(["虚构"], "虚构台账.xls"),
    new File(["虚构"], "虚构台账.xlsx"),
    new File([], "空.csv"),
    new File([new Uint8Array(24 * 1024 + 1)], "过大.csv"),
    new File([new Uint8Array(256 * 1024 + 1)], "过大.xlsx"),
    new File([new Uint8Array([255, 255])], "转码.csv"),
  ]) {
    await assert.rejects(readSample(file, station, signal), /样表|工作簿|文件/);
  }
  const controller = new AbortController();
  const pending = readSample(new File(["虚构"], "虚构.csv"), station, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});

test("有变更的预检须匹配站点、原件、原行号和各项计数，错误行不能用于确认", () => {
  const digest = "a".repeat(64);
  const row = { line: 2, id: "S1-D1", changed: true, assetCode: "001", errors: [] };
  const other = { line: 6, id: "S1-D2", changed: false, assetCode: "002", errors: [] };
  const report: Preview = {
    stationId: station,
    total: 2,
    valid: 2,
    invalid: 0,
    changed: 1,
    unchanged: 1,
    previewId: digest,
    rows: [row, other],
  };
  assert.equal(checkPreview(report, station, digest), report);
  const wrongStation = { ...other, id: "S2-D2", errors: ["请填写本站已有的设备编号"] };
  const rejected = { ...report, rows: [row, wrongStation], valid: 1, invalid: 1, unchanged: 0, previewId: null };
  assert.equal(checkPreview(rejected, station, digest), rejected);
  for (const bad of [
    null,
    { ...report, stationId: "S2" },
    { ...report, previewId: "b".repeat(64) },
    { ...report, unchanged: 0 },
    { ...report, valid: 1 },
    { ...report, rows: [other, row] },
    { ...report, rows: [row, { ...other, line: 2 }] },
    { ...report, rows: [row, wrongStation] },
    { ...report, rows: [{ ...row, nextVersion: 1 }, other] },
    { ...report, rows: [{ ...row, nextVersion: 2.5 }, other] },
    { ...report, rows: [row, { ...other, nextVersion: 3 }] },
    { ...rejected, previewId: digest },
  ]) {
    assert.throws(() => checkPreview(bad, station, digest), /预检结果/);
  }
});

test("同一行只改备注时核对写入版本，整份旧回执不能指向先前批次", () => {
  const target = { stationId: station, line: 2, id: "S1-D4", assetCode: "000012" };
  const preview: Preview = {
    stationId: station,
    total: 1,
    valid: 1,
    invalid: 0,
    changed: 1,
    unchanged: 0,
    previewId: "b".repeat(64),
    rows: [{ ...target, changed: true, errors: [], nextVersion: 3 }],
  };
  const saved = {
    ...target,
    version: 3,
    note: "虚构第二版补记",
    commissionedAt: null,
    registeredAt: null,
    organization: "",
  };
  const receipt: Batch = {
    stationId: station,
    role: "operator",
    total: 1,
    imported: 1,
    unchanged: 0,
    id: "2".repeat(32),
    at: "2026-01-02T11:18:00+08:00",
    rows: [saved],
  };
  const previous = {
    ...receipt,
    id: "1".repeat(32),
    at: "2026-01-01T10:28:00+08:00",
    rows: [{ ...saved, version: 2, note: "虚构第一版补记" }],
  };
  assert.ok(matchesPreview(receipt, preview));
  assert.equal(matchesPreview(null, preview), false);
  assert.equal(matchesPreview({ ...receipt, rows: Array(1) }, preview), false);
  assert.equal(matchesPreview({ ...receipt, rows: JSON.parse("[null]") }, preview), false);
  assert.equal(matchesPreview(previous, preview), false);
  for (const override of [{ line: 3 }, { stationId: "S2" }, { id: "S1-D1" }, { assetCode: "12" }, { version: 4 }]) {
    assert.equal(matchesPreview({ ...receipt, rows: [{ ...saved, ...override }] }, preview), false);
  }
  const older = { ...preview, rows: [{ ...target, changed: true, errors: [] }] };
  assert.equal(matchesPreview(receipt, older), false);
  const current = { stationId: station, id: target.id, version: 2 };
  assert.deepEqual(legacyPreview(older, [current]), preview);
  for (const rows of [
    [],
    [null],
    [current, current],
    [{ ...current, stationId: "S2" }],
    [{ ...current, version: 0 }],
  ]) {
    assert.throws(() => legacyPreview(older, rows), /台账版本/);
  }
});
