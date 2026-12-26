import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DrillLookup } from "../src/app/dashboard/tickets/_drills/drills";
import {
  fetchReceipt,
  filterError,
  initial,
  type Receipt,
  type ReceiptView,
  receiptNotice,
  receiptPath,
  validReceipts,
} from "../src/app/dashboard/tickets/_drills/receipt";
import { Receipts, Results } from "../src/app/dashboard/tickets/_drills/receipts";
import type { Context, ReceiptStep } from "../src/app/dashboard/tickets/_drills/records";
import { ApiError } from "../src/lib/api";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

const ctx: Context = {
  role: "manager",
  actorId: null,
  stationId: "S1",
  devices: new Map([
    ["S1-D1", "虚构甲"],
    ["S1-D2", "虚构乙"],
  ]),
};
const id = `drill-${"c".repeat(32)}`;
const filters = { type: "operation", deviceId: "S1-D2", status: "returned", id };
const csv = "\uFEFF演练声明,版本\r\n本机虚构演练,4\r\n";
const digest = (text: string) => createHash("sha256").update(text);
const signal = new AbortController().signal;

function sample(): ReceiptView {
  const first: ReceiptStep = {
    version: 1,
    role: "operator",
    action: "fill",
    at: "2030-11-21T13:30:00+08:00",
    status: "pending",
    deviceId: "S1-D1",
    title: "虚构主题甲",
    note: "初稿",
  };
  const back: ReceiptStep = {
    ...first,
    version: 2,
    action: "return",
    role: "reviewer",
    status: "returned",
    note: "第一次意见（虚构）",
  };
  const again: ReceiptStep = {
    ...first,
    version: 3,
    deviceId: "S1-D2",
    title: "虚构主题乙",
    action: "resubmit",
    note: "虚构更正",
  };
  const last: ReceiptStep = {
    ...again,
    version: 4,
    action: "return",
    role: "reviewer",
    status: "returned",
    note: "第二次意见（虚构）",
  };
  const row: Receipt = {
    stationId: "S1",
    id,
    type: "operation",
    status: "returned",
    deviceId: last.deviceId,
    title: last.title,
    version: 4,
    createdAt: first.at,
    updatedAt: last.at,
    history: [first, back, again, last],
    corrections: [
      { before: { ...first }, returned: { ...back }, after: { ...again } },
      { before: { ...again }, returned: { ...last }, after: null },
    ],
  };
  return {
    stationId: "S1",
    filters: { ...filters },
    items: [row],
    notice: receiptNotice,
    recordCount: 1,
    stepCount: 4,
    snapshot: `0123456789ab${"1".repeat(52)}`,
    csvSha256: digest(csv).digest("hex"),
  };
}

test("同尾号按钮正文和辅助标签均显示完整演练号，回查传回各自完整号", () => {
  const ids = [id, id.replace("drill-c", "drill-d")];
  const selected: string[] = [];
  for (const value of ids) {
    const button = DrillLookup({ id: value, showReceipts: (key) => selected.push(key) });
    const html = renderToStaticMarkup(button);
    assert.equal(html.replace(/<[^>]*>/g, ""), `回查 · ${value}`);
    assert(html.includes(`aria-label="回查演练记录 ${value}"`));
    assert(html.includes(`title="${value}"`));
    button.props.onClick();
  }
  assert.deepEqual(selected, ids);
});

test("原设备只出现在历史内，四项精确匹配，清空筛选不拼空参数", () => {
  const view = sample();
  assert(validReceipts(ctx, filters, view));
  assert.equal(receiptPath("S1", initial), "/stations/S1/permit-drills/receipts");
  assert.equal(
    receiptPath("S1", filters),
    `/stations/S1/permit-drills/receipts?id=${id}&type=operation&status=returned&deviceId=S1-D2`,
  );
  assert(filterError(ctx, { ...filters, id: id.slice(-8) }));
  assert(filterError(ctx, { ...filters, deviceId: "S2-D1" }));
  for (const patch of [
    { deviceId: "S1-D1" },
    { status: "pending" },
    { type: "work" },
    { id: `drill-${"f".repeat(32)}` },
  ]) {
    const next = { ...filters, ...patch };
    assert(!validReceipts(ctx, next, view));
    assert(!validReceipts(ctx, next, { ...view, filters: next }));
  }
  assert(!validReceipts(ctx, initial, view));
  assert(validReceipts(ctx, initial, { ...view, filters: {} }));
});

test("回查按版本逐轮核对，错配上轮、缺步、回填待重送、泄露身份及重复编号全部拒绝", () => {
  const cases: ((row: Receipt) => void)[] = [
    (row) => {
      row.corrections[1].before = row.history[0];
    },
    (row) => {
      row.corrections[1].returned.note = "不同意见（虚构）";
    },
    (row) => {
      row.corrections[0].after = null;
    },
    (row) => {
      row.corrections[1].after = row.history[2];
    },
    (row) => {
      row.corrections.reverse();
    },
    (row) => {
      row.corrections.pop();
    },
    (row) => {
      row.history.splice(1, 1);
    },
    (row) => {
      row.history[0].deviceId = "S2-D1";
    },
    (row) => {
      row.history[1].role = "manager";
    },
    (row) => {
      row.history[2].at = "2030-11-21T10:01:00+08:00";
    },
    (row) => {
      Object.assign(row.history[0], { actorId: null });
    },
    (row) => {
      Object.assign(row.corrections[0].before, { requestId: "demo" });
    },
    (row) => {
      Object.assign(row, { allowedActions: [] });
    },
  ];
  for (const change of cases) {
    const view = sample();
    change(view.items[0]);
    assert(!validReceipts(ctx, filters, view));
  }
  const view = sample();
  for (const change of [
    { notice: "" },
    { recordCount: 2 },
    { stepCount: 5 },
    { stationId: "S2" },
    { snapshot: "" },
    { csvSha256: "A".repeat(64) },
    { items: [...view.items, ...view.items], recordCount: 2, stepCount: 8 },
  ]) {
    assert(!validReceipts(ctx, filters, { ...view, ...change }));
  }
});

test("真实查询和结果组件标明只读演练，展示两轮及待重送，空清单仍可下载", () => {
  const form = renderToStaticMarkup(
    createElement(Receipts, { ctx, stationName: "虚构电站", initialId: id, close: () => undefined }),
  );
  for (const str of [receiptNotice, "只读", "记录号", "票种", "当前状态", "当前设备", id, "返回流程演练"])
    assert(form.includes(str));
  const view = sample();
  const render = (data: ReceiptView) =>
    renderToStaticMarkup(createElement(Results, { ctx, filters, view: data, reload: () => undefined }));
  const html = render(view);
  for (const str of [
    "本轮原送审 · V1",
    "更正重送 · V3",
    "本轮原送审 · V3",
    "第 1 轮 · 已重送",
    "第 2 轮 · 待重送",
    "尚未更正重送",
    "第一次意见",
    "第二次意见",
    "虚构甲",
    "虚构乙",
    "运行员",
    "审核员",
    "共 1 条演练 · 4 步",
    "下载演练回执 CSV",
    receiptNotice,
  ])
    assert(html.includes(str), str);
  assert.doesNotMatch(html, /请求号|actorId|填票演练|<input|<textarea/);
  const empty = { ...view, items: [], stepCount: 0, recordCount: 0 };
  assert(validReceipts(ctx, filters, empty));
  const blank = render(empty);
  assert.match(blank, /没有匹配的演练/);
  assert.match(blank, /下载演练回执 CSV/);
  assert.doesNotMatch(blank, / disabled=|<details/);
});

function response(text: string, type = "text/csv; charset=utf-8", signed: string | null = text) {
  const headers = new Headers({ "Content-Type": type });
  if (signed !== null) headers.set("Content-Digest", `sha-256=:${digest(signed).digest("base64")}:`);
  return new Response(text, { headers });
}

test("下载仅带本站同一组条件和完整快照，文件名与原字节一致，切站、切条件和终止后均不再发起", async (t) => {
  const view = sample();
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return response(csv);
  });
  const result = await fetchReceipt(ctx, filters, view, signal);
  assert(
    calls[0].endsWith(
      `/stations/S1/permit-drills/receipts/export?id=${id}&type=operation&status=returned&deviceId=S1-D2&snapshot=${view.snapshot}`,
    ),
  );
  assert.equal(result.name, "电力云平台-两票虚构演练回执-S1-0123456789ab.csv");
  assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()), new TextEncoder().encode(csv));
  await assert.rejects(fetchReceipt(ctx, initial, view, signal));
  await assert.rejects(fetchReceipt({ ...ctx, stationId: "S2" }, filters, view, signal));
  await assert.rejects(fetchReceipt(ctx, filters, { ...view, csvSha256: "" }, signal));
  await assert.rejects(fetchReceipt(ctx, filters, view, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(calls.length, 1);
});

test("同站回执按快照前十二位辨认，界面与下载同名，同版重下不变", async (t) => {
  t.mock.method(globalThis, "fetch", async () => response(csv));
  const view = sample();
  const current = await fetchReceipt(ctx, filters, view, signal);
  assert.equal((await fetchReceipt(ctx, filters, view, signal)).name, current.name);
  const next = { ...view, filters: {}, snapshot: `fedcba987654${view.snapshot.slice(12)}` };
  const other = await fetchReceipt(ctx, initial, next, signal);
  assert.notEqual(current.name, other.name);
  assert.equal(other.name, "电力云平台-两票虚构演练回执-S1-fedcba987654.csv");
  const html = renderToStaticMarkup(
    createElement(Results, { ctx, filters: initial, view: next, reload: () => undefined }),
  );
  assert(html.includes(other.name));
  assert(!html.includes(next.snapshot));
});

test("同时拒绝缺少响应摘要、错摘要、完整旧表及旧摘要、无 BOM 的换包、错误文件类型和过期快照", async (t) => {
  const view = sample();
  const prior = csv.replace(",4", ",2");
  const mock = t.mock.method(globalThis, "fetch", async () => response(csv, undefined, null));
  const run = () => fetchReceipt(ctx, filters, view, signal);
  await assert.rejects(run(), /缺少校验信息/);
  mock.mock.mockImplementation(async () => response(csv, undefined, prior));
  await assert.rejects(run(), /下载内容与本次响应不符/);
  for (const text of [prior, csv.slice(1)]) {
    mock.mock.mockImplementation(async () => response(text));
    await assert.rejects(run(), /当前清单/);
  }
  for (const type of ["text/plain", "application/pdf", "text/csv-fake"]) {
    mock.mock.mockImplementation(async () => response(csv, type));
    await assert.rejects(run(), /文件类型/);
  }
  mock.mock.mockImplementation(async () => Response.json({ error: "虚构快照已变更，请刷新" }, { status: 409 }));
  await assert.rejects(run(), (e) => e instanceof ApiError && e.status === 409);
  const active = new AbortController();
  mock.mock.mockImplementation(async () => {
    active.abort();
    return response(csv);
  });
  await assert.rejects(fetchReceipt(ctx, filters, view, active.signal), { name: "AbortError" });
});
