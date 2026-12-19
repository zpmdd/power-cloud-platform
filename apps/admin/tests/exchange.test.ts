import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  allowed,
  canRetry,
  draftFor,
  matchingReceipt,
  publicationFor,
  type Request,
  receiptText,
  replaySample,
  sampleFor,
  selectMessage,
  submit,
} from "../src/app/dashboard/records/_exchange/actions";
import { ReceiveForm, ShareForm } from "../src/app/dashboard/records/_exchange/forms";
import { Alerts, Messages, Publications } from "../src/app/dashboard/records/_exchange/monitor";
import {
  type Alert,
  type Message,
  matchingInbox,
  type Overview,
  type Publication,
  type Subscription,
  validOverview,
} from "../src/app/dashboard/records/_exchange/protocol";
import assert from "node:assert/strict";
import test from "node:test";

// 全部为本站虚构样例，请求只交给进程内的替身。
const station = { id: "S1" };
const scope = { station, role: "operator" } as const;
const stamp = { at: "2026-11-01T12:00:00+08:00", role: "operator", actorId: null, version: 1 } as const;
const day = { date: "2026-11-01", version: 1, kwh: 246 };
const base: Overview = {
  stationId: station.id,
  simulation: true,
  maxRetries: 2,
  sources: ["meter-a", "meter-b"],
  subscribers: ["local-ops", "local-review"],
  devices: [
    { id: "S1-D1", name: "虚构电表" },
    { id: "S1-D2", name: "虚构电表" },
  ],
  days: [day],
  defects: [{ id: "demo-f", deviceId: "S1-D1" }],
  tasks: [{ id: "demo-t" }],
  messages: [],
  subscriptions: [],
  publications: [],
  alerts: [],
  inbox: [],
};
const broken = { ...draftFor(base), messageNo: "demo-bad", defectId: "demo-f", taskId: "demo-t", reading: "-1" };
const bad: Message = {
  ...stamp,
  stationId: "S1",
  id: `m-${"1".repeat(32)}`,
  source: "meter-a",
  messageNo: "demo-bad",
  deviceId: "S1-D1",
  date: day.date,
  dailyVersion: 1,
  dailyKwh: day.kwh,
  defectId: "demo-f",
  taskId: "demo-t",
  correctsId: null,
  kwh: null,
  status: "rejected",
  reason: "虚构读数无效",
};
const good: Message = {
  ...bad,
  id: `m-${"2".repeat(32)}`,
  messageNo: "demo-fix",
  correctsId: bad.id,
  kwh: 0,
  status: "accepted",
  reason: null,
};
const alert: Alert = {
  kind: "message",
  stationId: "S1",
  subjectId: bad.id,
  reason: "虚构读数无效",
  at: stamp.at,
  status: "open",
  recoveryId: null,
  recoveredAt: null,
};
const rejected: Overview = { ...base, messages: [bad], alerts: [alert] };
const received: Overview = {
  ...base,
  messages: [good, bad],
  alerts: [{ ...alert, status: "recovered", recoveryId: good.id, recoveredAt: good.at }],
};
const sub: Subscription = {
  ...stamp,
  id: `s-${"3".repeat(32)}`,
  stationId: "S1",
  source: good.source,
  subscriber: "local-ops",
};
const ready: Overview = { ...received, subscriptions: [sub] };
const first = { ...stamp, status: "failed", reason: "虚构投递失败" } as const;
const failed: Publication = {
  ...first,
  id: `p-${"4".repeat(32)}`,
  stationId: "S1",
  messageId: good.id,
  subscriptionId: sub.id,
  retriesLeft: 2,
  history: [first],
};
const second = { ...first, version: 2 };
const again: Publication = { ...failed, ...second, retriesLeft: 1, history: [first, second] };
const last = { ...first, version: 3 };
const exhausted: Publication = { ...again, ...last, retriesLeft: 0, history: [first, second, last] };
const success = { ...last, status: "delivered", reason: null } as const;
const delivered: Publication = { ...exhausted, ...success, history: [first, second, success] };
function published(p: Publication): Overview {
  const done = p.status === "delivered";
  const issue: Alert = {
    ...alert,
    kind: "publication",
    subjectId: p.id,
    reason: first.reason,
    status: done ? "recovered" : "open",
    recoveredAt: done ? p.at : null,
    recoveryId: done ? p.id : null,
  };
  return { ...ready, publications: [p], alerts: [...ready.alerts, issue], inbox: done ? [p] : [] };
}

const writer = { disabled: false, send: () => assert.fail("渲染不应提交") };
const change = () => assert.fail("渲染不应自动更改选择");

test("坏读数按拒收处理，纠正保留原关联，必须换号并核对日报新版本", () => {
  const result = sampleFor(base, broken);
  assert.ok("body" in result);
  assert.equal(result.body.kwh, -1);
  const small = sampleFor(base, { ...broken, reading: "0.0000001" });
  assert.ok("body" in small && allowed(base, { kind: "messages", body: small.body }));
  assert.ok("error" in sampleFor(base, { ...broken, reading: "1.00000000000000000001" }));
  assert.ok("error" in sampleFor(rejected, { ...broken, reading: "72" }));
  assert.equal(replaySample(bad), null);
  assert.match(receiptText({ ...bad, replayed: false }), /已拒收/);
  const updated = { ...rejected, days: [{ ...day, kwh: 123, version: 2 }] };
  const draft = { ...draftFor(updated, bad), messageNo: good.messageNo, reading: "0" };
  const expected = replaySample(good);
  assert.ok(expected);
  assert.deepEqual(sampleFor(updated, draft), { body: { ...expected, dailyVersion: 2 } });
  for (const patch of [
    { dailyVersion: 1 },
    { messageNo: bad.messageNo },
    { messageNo: "-x" },
    { reading: "-1" },
    { reading: "1.5" },
    { taskId: null },
    { defectId: null },
    { deviceId: "S1-D2" },
    { source: "meter-b" },
  ]) {
    assert.ok("error" in sampleFor(updated, { ...draft, ...patch }));
  }
  assert.ok("error" in sampleFor(received, { ...draft, dailyVersion: 1 }));
  assert.ok("error" in sampleFor({ ...base, days: [] }, broken));
  const html = renderToStaticMarkup(
    createElement(ReceiveForm, { data: updated, draft: { ...draft, dailyVersion: 1 }, writer, change }),
  );
  assert.match(html, /使用当前日报版本/);
  assert.match(html, /纠正拒收消息/);
  assert.match(html, /demo-f/);
  assert.match(html, /demo-t/);
  assert.match(html, /type="submit"[^>]*disabled/);
});

test("订阅筛选只可发布同来源的已接收消息，重放沿用首次模拟选项与旧日报", () => {
  const selection = selectMessage(received, good);
  assert.equal(publicationFor(received, selection).pair, null);
  assert.deepEqual(publicationFor(ready, selection).options, [good]);
  assert.equal(publicationFor(ready, { ...selection, messageId: bad.id }).pair, null);
  assert.equal(publicationFor(ready, { ...selection, subscriber: "local-review" }).pair, null);
  const pair = publicationFor(ready, selection).pair;
  assert.deepEqual(pair, { messageId: good.id, subscriptionId: sub.id });
  assert.ok(pair);
  const publish: Request = { kind: "publications", body: { ...pair, simulateFailure: true } };
  assert.ok(allowed(ready, publish));
  assert.ok(!allowed({ ...ready, subscriptions: [{ ...sub, source: "meter-b" }] }, publish));
  const current = published(delivered);
  assert.ok(!allowed(current, { ...publish, body: { ...pair, simulateFailure: false } }));
  const response = { ...delivered, replayed: true };
  assert.ok(matchingReceipt(current, publish, response, null));
  assert.ok(!matchingReceipt(current, { ...publish, body: { ...pair, simulateFailure: false } }, response, null));
  assert.match(receiptText(response), /重放.*已送达/);
  const html = renderToStaticMarkup(createElement(ShareForm, { data: current, writer, selection, change }));
  assert.match(html, /重放原发布/);
  assert.doesNotMatch(html, /模拟投递失败/);
  const old = replaySample(good);
  assert.ok(old);
  const revised = { ...current, days: [{ ...day, version: 2, kwh: 111 }] };
  const repeated: Request = { kind: "messages", body: old };
  assert.ok(allowed(revised, repeated));
  assert.ok(matchingReceipt(revised, repeated, { ...good, replayed: true }, null));
  assert.ok(!matchingReceipt(revised, repeated, { ...good, dailyKwh: 111, replayed: true }, null));
});

test("连续失败消耗重试次数，最后一次成功仅入箱一次，历史和告警均可核对", () => {
  for (const p of [failed, again, exhausted, delivered]) assert.ok(validOverview(published(p), "S1"));
  const current = published(again);
  const retry: Request = { kind: "retry", id: again.id, body: { version: 2, simulateFailure: false } };
  assert.ok(canRetry(again));
  assert.ok(!canRetry(delivered) && !canRetry(exhausted));
  assert.ok(!allowed(current, { ...retry, body: { ...retry.body, version: 1 } }));
  assert.ok(!allowed(published(exhausted), { ...retry, body: { ...retry.body, version: 3 } }));
  assert.ok(matchingReceipt(current, retry, { ...delivered, replayed: false }, null));
  assert.ok(!matchingReceipt(current, retry, { ...exhausted, replayed: false }, null));
  assert.ok(
    !matchingReceipt(
      current,
      retry,
      { ...delivered, replayed: false, history: [{ ...first, reason: "被改写" }, second, success] },
      null,
    ),
  );
  const after = published(delivered);
  assert.ok(matchingInbox(after, [delivered]));
  assert.ok(!matchingInbox(after, [delivered, delivered]));
  assert.ok(!matchingInbox(after, [{ ...delivered, stationId: "S2" }]));
  assert.ok(!matchingInbox(current, [delivered]));
  assert.ok(!validOverview({ ...after, alerts: current.alerts }, "S1"));
  const html = renderToStaticMarkup(createElement(Alerts, { data: after, openMessage: change, writer }));
  for (const item of [
    "已恢复",
    good.messageNo,
    "重试已送达",
    "虚构投递失败",
    "重试 2",
    "2026-11-01 12:00:00",
    delivered.id,
  ])
    assert.ok(html.includes(item));
  assert.doesNotMatch(html, /重试投递|纠正读数/);
  const limit = renderToStaticMarkup(createElement(Publications, { data: published(exhausted), writer }));
  assert.match(limit, /重试已用完/);
  assert.doesNotMatch(limit, /重试投递|模拟重试失败/);
});

test("只读监控不渲染写入口，空数据可读，混站、异常及关联缺失不展示", () => {
  const empty = { ...base, days: [], devices: [], tasks: [], defects: [] };
  assert.ok(validOverview(empty, "S1"));
  assert.match(
    renderToStaticMarkup(createElement(ReceiveForm, { data: empty, draft: draftFor(empty), writer, change })),
    /已有的日报/,
  );
  const view = published(failed);
  const html =
    renderToStaticMarkup(createElement(Messages, { data: view, openMessage: change })) +
    renderToStaticMarkup(createElement(Alerts, { data: view, openMessage: change })) +
    renderToStaticMarkup(createElement(Publications, { data: view }));
  assert.match(html, /虚构投递失败/);
  assert.doesNotMatch(html, /重试投递|纠正读数|去发布|重放接收/);
  assert.match(
    renderToStaticMarkup(createElement(Alerts, { data: view, openMessage: change, writer })),
    /模拟重试失败/,
  );
  assert.equal(validOverview(null, "S1"), false);
  assert.equal(validOverview({}, "S1"), false);
  for (const broken of [
    { simulation: false },
    { stationId: "S2" },
    { messages: [null] },
    { alerts: [null] },
    { days: ["bad"] },
    { tasks: [{ id: "demo-t", stationId: "S2" }] },
    { messages: [bad, { ...good, stationId: "S2" }] },
    { subscriptions: [] },
    { publications: [{ ...failed, history: [null] }] },
    { inbox: [failed] },
  ]) {
    assert.equal(validOverview({ ...view, ...broken }, "S1"), false);
  }
});

test("提交使用站内路径和精确请求体，拒收、纠正、订阅、发布、重试均按实际回执处理", async (t) => {
  const input = sampleFor(base, broken);
  assert.ok("body" in input);
  const correction = replaySample(good);
  assert.ok(correction);
  const steps: [Overview, Request, Message | Subscription | Publication][] = [
    [base, { kind: "messages", body: input.body }, bad],
    [rejected, { kind: "messages", body: correction }, good],
    [received, { kind: "subscriptions", body: { source: sub.source, subscriber: sub.subscriber } }, sub],
    [
      ready,
      { kind: "publications", body: { messageId: good.id, subscriptionId: sub.id, simulateFailure: true } },
      failed,
    ],
    [published(failed), { kind: "retry", id: failed.id, body: { version: 1, simulateFailure: true } }, again],
    [published(again), { kind: "retry", id: again.id, body: { version: 2, simulateFailure: false } }, delivered],
  ];
  let count = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const [, request, result] = steps[count++];
    const endpoint = request.kind === "retry" ? `publications/${request.id}/retry` : request.kind;
    assert.ok(url.endsWith(`/stations/S1/exchange/${endpoint}`));
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(String(init.body)), request.body);
    assert.equal(new Headers(init.headers).get("X-Demo-Role"), "operator");
    return Response.json({ ...result, replayed: false });
  });
  for (const [before, request, result] of steps) {
    const receipt = await submit(scope, before, request, new AbortController().signal);
    assert.deepEqual(receipt, { ...result, replayed: false });
  }
  assert.equal(count, 6);
});

test("切站、只读角色、冲突、异人或异站回执及已取消请求不能当成成功", async (t) => {
  const request: Request = { kind: "subscriptions", body: { source: sub.source, subscriber: sub.subscriber } };
  const controller = new AbortController();
  const actorId = "a".repeat(32);
  const response = { ...sub, replayed: false };
  let reply = () => Response.json(response);
  const mock = t.mock.method(globalThis, "fetch", async () => reply());
  for (const role of ["manager", "reviewer"] as const)
    await assert.rejects(submit({ ...scope, role }, base, request, controller.signal), { status: 403 });
  await assert.rejects(submit({ ...scope, station: { id: "S2" } }, base, request, controller.signal), { status: 403 });
  assert.equal(mock.mock.callCount(), 0);
  assert.ok(matchingReceipt(base, request, { ...response, actorId }, actorId));
  await assert.rejects(submit({ ...scope, actorId }, base, request, controller.signal), { status: 409 });
  reply = () => Response.json({ ...response, stationId: "S2" });
  await assert.rejects(submit(scope, base, request, controller.signal), { status: 409 });
  reply = () => Response.json({ error: "请刷新核对版本" }, { status: 409 });
  await assert.rejects(submit(scope, base, request, controller.signal), { status: 409, message: "请刷新核对版本" });
  reply = () => {
    controller.abort();
    return Response.json(response);
  };
  await assert.rejects(submit(scope, base, request, controller.signal), { name: "AbortError" });
  assert.deepEqual(request.body, { source: sub.source, subscriber: sub.subscriber });
});
