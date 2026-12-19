import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Planning } from "../src/app/dashboard/devices/_aerial/planning";
import type { Overview as Flights } from "../src/app/dashboard/devices/_aerial/records";
import type { Overview as Exchange } from "../src/app/dashboard/records/_exchange/protocol";
import type { List } from "../src/app/dashboard/tickets/_drills/records";
import type { DeviceDetail } from "../src/lib/power";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const base = process.env.POWER_CLOUD_TEST_LOCAL_SERVER;
if (!base || !/^http:\/\/127\.0\.0\.1:\d+\/api$/.test(base) || process.stdin.isTTY)
  throw new Error("请使用 npm run test:api 启动专用临时库。");

function readUsers(): [string, string][] {
  try {
    const rows: unknown = JSON.parse(readFileSync(0, "utf8"));
    if (
      Array.isArray(rows) &&
      rows.length === 2 &&
      rows[0]?.[0] !== rows[1]?.[0] &&
      rows.every(
        (row) => Array.isArray(row) && row.length === 2 && row.every((v) => typeof v === "string" && v.length > 0),
      )
    )
      return rows;
  } catch {
    // JSON 解析错误可能带有输入片段。
  }
  throw new Error("临时身份输入不可用，请重新运行 npm run test:api。");
}

const users = readUsers();
// 导入客户端前选用专用的临时账号服务。
process.env.NEXT_PUBLIC_API_BASE = base;
process.env.NEXT_PUBLIC_IDENTITY_MODE = "local";

test("同站同岗换人后，旧的采集、两票、机巢和模板请求均不发出，新身份仍可登记", async (t) => {
  const { identityState, jsonRequest, login, logout, stationPath, localIdentity } = await import("../src/lib/api");
  const exchange = await import("../src/app/dashboard/records/_exchange/actions");
  const tickets = await import("../src/app/dashboard/tickets/_drills/submit");
  const { deviceNames } = await import("../src/app/dashboard/tickets/_drills/records");
  const flights = await import("../src/app/dashboard/devices/_aerial/actions");
  const plans = await import("../src/app/dashboard/devices/_aerial/plan-changes");
  assert.ok(localIdentity);
  const signal = new AbortController().signal;
  const role = "operator" as const;
  const sid = "S1";
  const date = "2028-02-29";
  const get = <T>(tail: string) => jsonRequest<T>(role, stationPath(sid, tail), signal);
  async function enter(i: number) {
    await login(...users[i], signal);
    const actorId = identityState.getState().account?.actorId;
    assert.ok(actorId);
    return { role, stationId: sid, actorId };
  }
  const old = await enter(0);
  t.after(() => logout());
  const devices = deviceNames(await get<DeviceDetail[]>("devices"), sid);
  assert.ok(devices);
  const data = await get<Exchange>("exchange/overview");
  const candidate = data.candidates?.find((c) => c.kind === "device");
  assert.ok(candidate && data.serverTime);
  const message = {
    kind: "messages" as const,
    body: {
      ...candidate,
      source: data.sources[0],
      messageNo: "demo-device-1",
      correctsId: null,
      occurredAt: data.serverTime,
    },
  };
  const overview = await get<Flights>("aerial");
  const url = `aerial/planning?date=${date}`;
  const list = await get<Planning>(url);
  const edit = { action: "register", kind: "nest" } as const;
  const change = { kind: "template" } as const;
  const pending = (who: typeof old) => {
    const ctx = { ...who, devices };
    const drill = tickets.prepare(ctx, null, "fill", {
      type: "work",
      deviceId: "S1-D1",
      title: "虚构核对",
      note: "虚构演练",
    });
    assert.ok(typeof drill !== "string");
    const nest = flights.prepare(overview, who, edit, { ...flights.initialDraft(edit), code: "N-1", name: "虚构机巢" });
    const template = plans.prepareChange(who, overview, list, change, {
      ...plans.draftFor(change, date),
      code: "R-1",
      name: "虚构模板",
      deviceIds: ["S1-D1"],
    });
    return { ctx, drill, nest, template, scope: { ...who, station: { id: sid } } };
  };
  const previous = pending(old);
  await logout();
  const current = await enter(1);
  assert.ok(old.actorId !== current.actorId, "换人核验须使用两个不同身份");
  const transport = t.mock.method(globalThis, "fetch");
  try {
    const results = await Promise.allSettled([
      exchange.submit(previous.scope, data, message, signal),
      tickets.resolveRequest(previous.ctx, previous.drill, signal, false),
      flights.save(previous.nest, signal),
      plans.saveChange(previous.template, signal),
      flights.checkResult(previous.nest, signal),
      plans.checkChange(previous.template, signal),
      tickets.resolveRequest(previous.ctx, previous.drill, signal, true),
    ]);
    assert.equal(transport.mock.callCount(), 0);
    for (const [i, r] of results.entries()) {
      if (i === 1 || i === 6) {
        assert.ok(r.status === "fulfilled" && "kind" in r.value && r.value.kind === "conflict");
      } else {
        assert.ok(r.status === "rejected" && r.reason.status === 403);
      }
    }
  } finally {
    transport.mock.restore();
  }
  assert.equal((await get<Exchange>("exchange/overview")).messages.length, 0);
  assert.equal((await get<List>("permit-drills")).items.length, 0);
  assert.equal((await get<Flights>("aerial")).nests.length, 0);
  assert.equal((await get<Planning>(url)).templates.length, 0);
  const fresh = pending(current);
  const accepted = await exchange.submit(fresh.scope, data, message, signal);
  assert.ok(accepted.actorId === current.actorId, "登记回执身份不符");
  const receipt = await tickets.resolveRequest(fresh.ctx, fresh.drill, signal, false);
  assert.ok(receipt.kind === "saved" && receipt.row.history[0].actorId === current.actorId);
  assert.ok((await flights.save(fresh.nest, signal)).confirmed?.actorId === current.actorId, "机巢回执身份不符");
  assert.ok((await plans.saveChange(fresh.template, signal)).actorId === current.actorId, "模板回执身份不符");
});

type Operation = typeof import("../src/hooks/use-resource").useOperation;
type Execute = ReturnType<Operation>["execute"];

function Panel({
  useOperation,
  readOnly,
  receive,
}: {
  useOperation: Operation;
  readOnly: boolean;
  receive: (execute: Execute) => void;
}) {
  receive(useOperation({ readOnly }).execute);
  return null;
}

test("工作台旧操作在换人或重新登录后失效，未完成的请求不能沿用新会话", async (t) => {
  const { login, logout, jsonRequest, stationPath } = await import("../src/lib/api");
  const { useOperation } = await import("../src/hooks/use-resource");
  // 在组件中取得真实的执行函数。只核对请求和完成回调，不依赖某个浏览器的页面时序。
  function open(readOnly = false) {
    let start!: Execute;
    renderToStaticMarkup(
      createElement(Panel, {
        useOperation,
        readOnly,
        receive: (fn) => {
          start = fn;
        },
      }),
    );
    return start;
  }
  const path = stationPath("S1", "defects");
  const control = new AbortController().signal;
  const list = (signal: AbortSignal) => jsonRequest<unknown[]>("operator", path, signal);
  const write = (signal: AbortSignal) =>
    jsonRequest("operator", path, signal, {
      method: "POST",
      body: { deviceId: "S1-D1", categoryId: "INV-TEMP", description: "虚构换班核查" },
    });
  t.after(() => logout());
  await login(...users[0], control);
  const before = (await list(control)).length;
  const oldRead = open(true);
  const oldWrite = open();
  const pause = Promise.withResolvers<void>();
  const finished = t.mock.fn();
  const pending = open()(async (signal) => {
    await pause.promise;
    return await write(signal);
  }, finished);
  const late = Promise.withResolvers<number>();
  const awaiting = open(true)(() => late.promise, finished);
  await logout();
  await login(...users[1], control);
  const transport = t.mock.method(globalThis, "fetch");
  try {
    pause.resolve();
    late.resolve(1);
    await Promise.all([pending, awaiting, oldRead(list, finished), oldWrite(write, finished)]);
    assert.equal(transport.mock.callCount(), 0);
    assert.equal(finished.mock.callCount(), 0);
  } finally {
    transport.mock.restore();
  }
  assert.equal((await list(control)).length, before);
  const previousLogin = open();
  await logout();
  await login(...users[1], control);
  await previousLogin(write, finished);
  assert.equal((await list(control)).length, before);
  await open()(write, finished);
  assert.equal(finished.mock.callCount(), 1);
  assert.equal((await list(control)).length, before + 1);
});
