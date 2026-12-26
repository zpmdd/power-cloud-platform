import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { History } from "../src/app/dashboard/tickets/_drills/drill-dialog";
import { FlowGuide } from "../src/app/dashboard/tickets/_drills/flow-guide";
import { DrillFilters, filterDrills, initialFilters } from "../src/app/dashboard/tickets/_drills/list-filters";
import {
  type Action,
  allowed,
  type Context,
  type Drill,
  deviceNames,
  notice,
  steps,
  validList,
  validRecord,
} from "../src/app/dashboard/tickets/_drills/records";
import {
  type Draft,
  matchesReceipt,
  prepare,
  resolveRequest,
  type Submission,
} from "../src/app/dashboard/tickets/_drills/submit";
import assert from "node:assert/strict";
import test from "node:test";

// 仅使用虚构的设备和回执。
const stationId = "S1";
const devices = new Map([
  ["S1-D1", "虚构设备甲"],
  ["S1-D2", "虚构设备乙"],
]);
const operator: Context = { stationId, role: "operator", actorId: null, devices };
const reviewer: Context = { ...operator, role: "reviewer" };
const manager: Context = { ...operator, role: "manager" };
const draft: Draft = { type: "work", title: " 虚构主题甲 ", deviceId: "S1-D1", note: " 虚构说明 " };
const corrected: Draft = { ...draft, title: "更正主题（虚构）", deviceId: "S1-D2" };
const signal = new AbortController().signal;
const request = (ctx: Context, row: Drill | null, action: Action, fields = draft) => {
  const result = prepare(ctx, row, action, fields);
  assert(typeof result !== "string", String(result));
  return result;
};
function reply(input: Submission, status: Drill["status"]): Drill {
  const { before, body, action, expected, role, actorId } = input;
  const { type, title, deviceId, note } = expected;
  const version = (before?.version ?? 0) + 1;
  const at = `2026-11-06T09:00:0${version}+08:00`;
  const step = {
    version,
    requestId: body.requestId,
    action,
    status,
    role,
    actorId: actorId ?? null,
    at,
    deviceId,
    title,
    note,
  };
  return {
    stationId,
    id: `drill-${"a".repeat(32)}`,
    type,
    notice,
    title,
    deviceId,
    version,
    status,
    createdAt: before?.createdAt ?? at,
    updatedAt: at,
    allowedActions: [],
    history: [...(before?.history ?? []), step],
  };
}

function pending(): Drill {
  return { ...reply(request(operator, null, "fill"), "pending"), allowedActions: ["approve", "return"] };
}

test("演练待办定位按可办动作和退回状态组合，完整号、主题和当前设备均可检索", () => {
  const returned = reply(request(reviewer, pending(), "return"), "returned");
  returned.allowedActions = ["resubmit"];
  const other = { ...reply(request(operator, null, "fill", corrected), "pending"), id: `drill-b${"a".repeat(31)}` };
  const rows = [other, returned];
  assert(validList(operator, { stationId, notice, items: rows }));
  const mine = { ...initialFilters, mine: true };
  assert.deepEqual(filterDrills(operator, rows, mine), [returned]);
  assert.deepEqual(filterDrills(operator, rows, { ...mine, returned: true, query: "主题甲" }), [returned]);
  assert.deepEqual(filterDrills(operator, rows, { ...mine, query: "设备乙" }), []);
  for (const query of [other.id, " 更正主题 ", "设备乙", "s1-d2"]) {
    assert.deepEqual(filterDrills(operator, rows, { ...initialFilters, query }), [other]);
  }
  assert.deepEqual(filterDrills(operator, rows, initialFilters), [other, returned]);
});

test("演练待办定位允许管理者查找退回项，空结果显示匹配数和清空入口", () => {
  const rows = [reply(request(reviewer, pending(), "return"), "returned")];
  const filters = { ...initialFilters, returned: true };
  assert.deepEqual(filterDrills(manager, rows, filters), rows);
  const query = { ...filters, query: "设备乙" };
  const matched = filterDrills(manager, rows, query).length;
  const html = renderToStaticMarkup(
    createElement(DrillFilters, { ctx: manager, filters: query, change: () => undefined, matched, total: rows.length }),
  );
  assert.match(html, /退回待更正/);
  assert.match(html, /匹配 0 条 \/ 共 1 条/);
  assert.match(html, /没有匹配的演练/);
  assert.match(html, />清空筛选<\/button>/);
  assert.doesNotMatch(html, /我可办理/);
});

function guide(row: Drill, ctx: Context) {
  return renderToStaticMarkup(createElement(FlowGuide, { row, actions: allowed(ctx, row) }));
}

test("演练流转指引按实际退回与重送展示进度，重送后仍需审核", () => {
  const row = reply(request(reviewer, pending(), "return"), "returned");
  row.allowedActions = ["resubmit"];
  const returned = guide(row, operator);
  assert.match(returned, /当前 · 已退回 · V2/);
  assert.match(returned, /下一步 · 运行员 · 更正重送/);
  assert.match(returned, /审核退回 1 次 · 更正重送 0 次 · 本轮待重送/);

  const again = reply(request(operator, row, "resubmit", corrected), "pending");
  const waiting = guide(again, manager);
  assert.match(waiting, /当前 · 待审核 · V3/);
  assert.match(waiting, /当前身份仅可查阅/);
  assert.match(waiting, /下一步 · 审核员 · 审核退回 或 审核通过/);
  assert.match(waiting, /审核退回 1 次 · 更正重送 1 次/);
  assert.match(waiting, /已完成　填票送审<\/p>/);
  assert.match(waiting, /未完成　审核通过 → 模拟签发/);
  assert.doesNotMatch(waiting, /本轮待重送|<button/);
});

test("演练流转指引显示岗位交接，操作票归档后无待办", () => {
  let row = reply(request(operator, null, "fill", { ...draft, type: "operation" }), "pending");
  for (const action of ["approve", "issue", "permit", "execute", "finish", "archive"] as const) {
    const ctx = steps[action].role === "operator" ? operator : reviewer;
    row.allowedActions = [action];
    if (action === "execute") assert.match(guide(row, ctx), /下一步 · 运行员 · 模拟执行/);
    if (action === "archive") assert.match(guide(row, ctx), /下一步 · 审核员 · 演练归档/);
    row = reply(request(ctx, row, action), steps[action].to);
  }
  const html = renderToStaticMarkup(createElement(FlowGuide, { row }));
  assert.match(html, /只读回查/);
  assert.match(html, /演练已归档 · V7/);
  assert.match(html, /无待办/);
  assert.match(html, /已完成　填票送审 → 审核通过 → 模拟签发 → 模拟许可 → 模拟执行 → 终结 → 演练归档/);
  assert.doesNotMatch(html, /下一步|未完成|审核退回|更正重送/);
});

test("两种票的退回、更正换设备和模拟流转均逐次带版本，归档后禁止再办", async (t) => {
  let receipt: Drill;
  const calls: { path: string; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "POST");
    calls.push({ path: new URL(url).pathname, body: JSON.parse(String(init.body)) });
    return Response.json(receipt);
  });
  for (const type of ["work", "operation"] as const) {
    let row: Drill | null = null;
    const route: [Context, Action, Drill["status"]][] = [
      [operator, "fill", "pending"],
      [reviewer, "return", "returned"],
      [operator, "resubmit", "pending"],
      [reviewer, "approve", "approved"],
      [reviewer, "issue", "issued"],
      [reviewer, "permit", "permitted"],
      [operator, "execute", "executed"],
      [operator, "finish", "finished"],
      [reviewer, "archive", "archived"],
    ];
    for (const [ctx, action, status] of route) {
      if (row) row.allowedActions = [action];
      const submit = request(ctx, row, action, action === "resubmit" ? corrected : { ...draft, type });
      receipt = reply(submit, status);
      const result = await resolveRequest(ctx, submit, signal, false);
      assert.equal(result.kind, "saved");
      const target: string = row ? `/${row.id}/actions` : "";
      const edit = action === "resubmit" ? { title: corrected.title, deviceId: corrected.deviceId } : {};
      assert.deepEqual(calls.at(-1), {
        path: `/api/stations/S1/permit-drills${target}`,
        body: row
          ? { requestId: submit.body.requestId, version: row.version, action, note: draft.note, ...edit }
          : { ...draft, type, requestId: submit.body.requestId },
      });
      row = result.row;
      assert.equal(row.type, type);
    }
    assert(row);
    assert.equal(row.version, 9);
    assert.equal(row.status, "archived");
    assert.equal(typeof prepare(reviewer, row, "archive", draft), "string");
    assert(validRecord(manager, row));
    const html = renderToStaticMarkup(createElement(History, { row, ctx: manager }));
    for (const name of [
      "退回原因",
      "虚构设备甲",
      "虚构设备乙",
      "虚构主题甲",
      "更正主题",
      "模拟许可",
      "演练归档",
      row.history[2].requestId,
    ])
      assert(html.includes(name));
    assert(html.indexOf("V9") < html.indexOf("V1"));
  }
  assert.equal(calls.length, 18);
});

test("按当前 allowedActions 限制提交，校验本站设备、空态、说明长度和退回必填", () => {
  const row = pending();
  assert.deepEqual(allowed(reviewer, row), ["approve", "return"]);
  assert.deepEqual(allowed(reviewer, { ...row, allowedActions: [] }), []);
  assert.deepEqual(allowed(manager, row), []);
  assert.deepEqual(allowed({ ...operator, devices: new Map() }, null), []);
  assert.deepEqual(allowed({ ...operator, actorId: undefined }, null), []);
  assert(validList(operator, { stationId, notice, items: [] }));
  for (const ctx of [operator, manager, { ...reviewer, stationId: "S2" }])
    assert.equal(typeof prepare(ctx, row, "return", draft), "string");
  assert.equal(typeof prepare(reviewer, row, "permit", draft), "string");
  for (const note of ["", "　\n ", "甲".repeat(501), "\u200b"])
    assert.equal(typeof prepare(reviewer, row, "return", { ...draft, note }), "string");
  assert.equal(typeof prepare(reviewer, row, "approve", { ...draft, note: "" }), "object");
  for (const fields of [{ deviceId: "S2-D1" }, { title: "  " }, { title: "甲".repeat(101) }]) {
    assert.equal(typeof prepare(operator, null, "fill", { ...draft, ...fields }), "string");
  }
  const device = {
    id: "S1-D1",
    name: "虚构设备甲",
    stationId,
    status: "normal",
    type: "虚构",
    model: "虚构",
    attachmentId: "虚构",
  } as const;
  assert.equal(deviceNames([device], "S2"), undefined);
  assert.equal(deviceNames([device, device], stationId), undefined);
  assert.equal(deviceNames([device], stationId)?.get(device.id), device.name);
});

test("稳定身份、同人换角色和演示模式隔离，明细或回执改写旧版本时拒绝", () => {
  const author = { ...operator, actorId: "a".repeat(32) };
  const reader = { ...reviewer, actorId: "b".repeat(32) };
  const first = reply(request(author, null, "fill"), "pending");
  first.allowedActions = ["return"];
  assert(validRecord(reader, first));
  assert.deepEqual(allowed(reviewer, first), []);
  assert.deepEqual(allowed({ ...reader, actorId: author.actorId }, first), []);
  const send = request(reader, first, "return");
  const saved = reply(send, "returned");
  assert(matchesReceipt(reader, send, saved));
  for (const field of [
    { actorId: "c".repeat(32) },
    { actorId: author.actorId },
    { actorId: null },
    { note: "虚构异文" },
    { requestId: "other" },
    { deviceId: "S1-D2" },
    { at: "2026-02-30T10:00:00+08:00" },
  ]) {
    const altered = structuredClone(saved);
    Object.assign(altered.history[1], field);
    assert(!matchesReceipt(reader, send, altered));
  }
  const changed = structuredClone(saved);
  changed.history[0].note = "不同历史（虚构）";
  assert(!validRecord(reader, changed, first));
  assert(!validRecord(reader, first, saved));
  for (const mismatch of [
    { stationId: "S2" },
    { notice: "" },
    { id: `drill-${"d".repeat(32)}` },
    { type: "operation" as const },
    { version: 3 },
    { history: [] },
  ]) {
    assert(!matchesReceipt(reader, send, { ...saved, ...mismatch }));
  }
  assert(!validList(reader, { stationId, notice, items: [saved, saved] }));
  assert(!validList(reader, { stationId, notice, items: [saved, { ...saved, id: `drill-${"e".repeat(32)}` }] }));
});

test("送审断线后按原请求重试和只读核对均能找回，允许已退回的较新版本", async (t) => {
  const fill = request(operator, null, "fill");
  const first = reply(fill, "pending");
  first.allowedActions = ["return"];
  const next = reply(request(reviewer, first, "return"), "returned");
  next.allowedActions = ["resubmit"];
  const attempts: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert(url.endsWith("/stations/S1/permit-drills"));
    if (init.method === "GET") return Response.json({ stationId, notice, items: [next] });
    attempts.push(String(init.body));
    if (attempts.length === 1) throw new TypeError("虚构中断");
    return Response.json(next);
  });
  assert.equal((await resolveRequest(operator, fill, signal, false)).kind, "uncertain");
  for (const check of [true, false])
    assert.deepEqual(await resolveRequest(operator, fill, signal, check), { kind: "saved", row: next });
  assert.deepEqual(attempts, [JSON.stringify(fill.body), JSON.stringify(fill.body)]);
  assert.notEqual(request(operator, null, "fill").body.requestId, fill.body.requestId);
});

test("过期动作仅重读本条，不能将其他人的相同动作当作自己的回执，切站或换人后不发出旧请求", async (t) => {
  const row = pending(),
    send = request(reviewer, row, "approve");
  const other = reply(request(reviewer, row, "approve"), "approved");
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(new URL(url).pathname);
    if (init.method === "GET") return Response.json(other);
    if (calls.length === 1) return Response.json({ error: "虚构冲突" }, { status: 409 });
    if (calls.length === 3) return Response.json({ error: "虚构拒绝" }, { status: 403 });
    return Response.json(other);
  });
  for (const ctx of [manager, { ...reviewer, stationId: "S2" }, { ...reviewer, actorId: "c".repeat(32) }]) {
    assert.equal((await resolveRequest(ctx, send, signal, false)).kind, "conflict");
  }
  assert.equal(calls.length, 0);
  const url = `/api/stations/S1/permit-drills/${row.id}`;
  assert.equal((await resolveRequest(reviewer, send, signal, false)).kind, "conflict");
  assert.equal((await resolveRequest(reviewer, send, signal, true)).kind, "conflict");
  assert.deepEqual(calls, [`${url}/actions`, url]);
  assert.equal((await resolveRequest(reviewer, send, signal, false)).kind, "edit");
  assert.equal((await resolveRequest(reviewer, send, signal, false)).kind, "uncertain");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(resolveRequest(reviewer, send, controller.signal, true), { name: "AbortError" });
});
