import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  allowed,
  canRetry,
  draftFor,
  hasCaptureInput,
  matchingReceipt,
  publicationFor,
  type Request,
  receiptText,
  replaySample,
  sampleFor,
  selectMessage,
  submit,
  timePreset,
} from "../src/app/dashboard/records/_exchange/actions";
import { ReceiveForm, ShareForm } from "../src/app/dashboard/records/_exchange/forms";
import { Alerts, Messages, Publications } from "../src/app/dashboard/records/_exchange/monitor";
import {
  type Alert,
  type Candidate,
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
const initial = draftFor(base);
assert.ok("reading" in initial);
const broken = { ...initial, messageNo: "demo-bad", defectId: "demo-f", taskId: "demo-t", reading: "-1" };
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

const site: Candidate = { kind: "station", recordId: "S1", recordVersion: 1, value: "active" };
const device: Candidate = { kind: "device", recordId: "S1-D1", recordVersion: 1, value: "S1-MC-INV-A" };
const streams: Overview = {
  ...base,
  serverTime: stamp.at,
  delayThresholdSeconds: 300,
  candidates: [
    site,
    device,
    { kind: "defect", recordId: "demo-f", recordVersion: 1, value: "reported" },
    { kind: "inspection", recordId: "demo-t", recordVersion: 1, value: "assigned" },
  ],
};

test("虚构站首次打开采集与订阅表单显示字段、单位和本地发布范围，空草稿不提示错误", () => {
  const receive = renderToStaticMarkup(
    createElement(ReceiveForm, { data: streams, draft: draftFor(streams), writer, change }),
  );
  assert.match(receive, /消息号/);
  assert.match(receive, /设备读数（kWh）/);
  assert.match(receive, /发生时间（东八区）/);
  assert.match(receive, /接收样例/);
  assert.doesNotMatch(receive, /role="alert"|aria-invalid="true"|请填写数字读数/);
  const share = renderToStaticMarkup(
    createElement(ShareForm, { data: streams, selection: selectMessage(streams), writer, change }),
  );
  assert.match(share, /<section[^>]*id="exchange-share"[^>]*aria-label="订阅与本地发布"/);
  assert.match(share, /采集来源/);
  assert.match(share, /本地收件箱/);
  assert.match(share, /发布到本地/);
});

test("只保护未发送采集输入与纠正，浏览和更换默认关联不占用离开保护", () => {
  assert.equal(hasCaptureInput(initial), false);
  assert.equal(hasCaptureInput({ ...initial, source: "meter-b", deviceId: "S1-D2", taskId: "demo-t" }), false);
  assert.equal(hasCaptureInput({ ...initial, reading: "0" }), true);
  assert.equal(hasCaptureInput({ ...initial, reading: "-1" }), true);
  assert.equal(hasCaptureInput({ ...initial, messageNo: "demo-unsent" }), true);
  assert.equal(hasCaptureInput(draftFor(rejected, bad)), true);
  for (const kind of ["energy", "station", "device", "defect", "inspection"] as const) {
    const draft = draftFor(streams, undefined, kind);
    const time = draft.occurredAt;
    assert.equal(hasCaptureInput(draft, time), false);
    assert.equal(hasCaptureInput({ ...draft, occurredAt: "" }, time), true);
    assert.equal(hasCaptureInput({ ...draft, occurredAt: timePreset(streams, true) }, time), true);
    if ("recordId" in draft) assert.equal(hasCaptureInput({ ...draft, value: "demo-mismatch" }, time), true);
  }
});

const late = "2026-11-01T11:54:59+08:00";
const threshold = "2026-11-01T11:55:00+08:00";
function event(sequence: number, delaySeconds: number, c: Candidate = site): Message {
  return {
    ...stamp,
    ...c,
    source: "meter-a",
    stationId: "S1",
    id: `m-${String(sequence).padStart(32, "0")}`,
    version: 1,
    messageNo: `demo-${sequence}`,
    status: "accepted",
    reason: null,
    correctsId: null,
    expectedValue: c.value,
    receivedAt: stamp.at,
    occurredAt: delaySeconds === 301 ? late : threshold,
    delaySeconds,
    delayed: delaySeconds > 300,
    sequence,
  };
}
function delayIssue(m: Message, recovery?: Message): Alert {
  return {
    ...alert,
    subjectId: m.id,
    kind: "delay",
    reason: "超过虚构演练延迟阈值 300 秒",
    status: recovery ? "recovered" : "open",
    recoveryId: recovery?.id ?? null,
    recoveredAt: recovery?.at ?? null,
  };
}

test("五类样例按本站候选生成独立字段，非电量不依赖日报且不能混用单位", async (t) => {
  const snapshot = { ...streams, days: [] };
  assert.ok(validOverview(snapshot, "S1", true));
  const rows = snapshot.candidates ?? [];
  assert.equal(rows.length, 4);
  let index = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const candidate = rows[index++];
    assert.ok(url.endsWith("/stations/S1/exchange/messages"));
    const expected = {
      ...candidate,
      messageNo: `demo-${index}`,
      source: "meter-a",
      occurredAt: threshold,
      correctsId: null,
    };
    assert.deepEqual(JSON.parse(String(init.body)), expected);
    return Response.json({ ...event(index, 300, candidate), replayed: false });
  });
  for (const candidate of rows) {
    const draft = {
      ...draftFor(snapshot, undefined, candidate.kind),
      messageNo: `demo-${index + 1}`,
      occurredAt: threshold,
    };
    const sample = sampleFor(snapshot, draft);
    assert.ok("body" in sample);
    const response = await submit(
      scope,
      snapshot,
      { kind: "messages", body: sample.body },
      new AbortController().signal,
    );
    assert.ok("messageNo" in response && "recordId" in response);
    assert.equal(response.expectedValue, candidate.value);
    const view = { ...snapshot, messages: [response] };
    const html =
      renderToStaticMarkup(createElement(ReceiveForm, { data: view, draft, writer, change })) +
      renderToStaticMarkup(createElement(Messages, { data: view, openMessage: change }));
    assert.ok(html.includes(candidate.recordId) && html.includes(candidate.value));
    assert.match(html, /及时样例/);
    assert.match(html, /延迟样例/);
    assert.match(html, /接收快照/);
    assert.doesNotMatch(html, /kWh|填入坏读数/);
  }
  const energy = draftFor(streams);
  assert.ok("reading" in energy);
  const sample = sampleFor(streams, { ...energy, messageNo: "demo-energy", reading: "0" });
  assert.ok("body" in sample && "kwh" in sample.body);
  assert.equal(sample.body.kind, "energy");
  assert.equal(sample.body.occurredAt, stamp.at);
  assert.equal(sample.body.kwh, 0);
  assert.ok(!("value" in sample.body));
  const empty = { ...snapshot, candidates: [] };
  const selection = draftFor(empty, undefined, "device");
  assert.ok("error" in sampleFor(empty, { ...selection, messageNo: "demo-empty" }));
  assert.match(
    renderToStaticMarkup(createElement(ReceiveForm, { data: empty, draft: selection, writer, change })),
    /暂无可关联/,
  );
});

test("东八区时刻和阈值边界，跨年样例与本机时区无关，异常时刻不得提交", () => {
  assert.equal(timePreset(streams, true), late);
  assert.equal(timePreset(streams, false), stamp.at);
  assert.equal(timePreset({ ...streams, serverTime: "2027-01-01T00:00:10+08:00" }, true), "2026-12-31T23:55:09+08:00");
  const draft = draftFor(streams, undefined, "station");
  for (const occurredAt of [
    "",
    "2026-02-29T12:00:00+08:00",
    "2026-11-01T12:00:01+08:00",
    "2026-11-01T12:00:00",
    "2026-11-01T04:00:00Z",
  ]) {
    assert.ok("error" in sampleFor(streams, { ...draft, messageNo: "demo-time", occurredAt }));
  }
  const m = event(1, 300);
  assert.ok(validOverview({ ...streams, messages: [m] }, "S1", true));
  for (const patch of [
    { delayed: true },
    { receivedAt: late },
    { delaySeconds: 299 },
    { sequence: 2 },
    { sequence: null },
    { expectedValue: "inactive" },
    { kwh: 0 },
    { stationId: "S2" },
  ]) {
    assert.ok(!validOverview({ ...streams, messages: [{ ...m, ...patch }] }, "S1", true));
  }
  for (const c of [
    null,
    { ...site, recordId: "S2" },
    { ...device, value: "S2-MC-INV-A" },
    { ...site, value: null },
    { ...device, stationId: "S2" },
    { ...site, recordVersion: 0 },
    { ...device, kind: "other" },
  ]) {
    assert.ok(!validOverview({ ...streams, candidates: [c] }, "S1", true));
  }
  assert.ok(!validOverview(base, "S1", true));
});

test("同秒按序号取同来源同类首条及时回执，跨来源、跨类别、拒收及重放均不可恢复", () => {
  const first = event(1, 301),
    second = event(2, 301);
  const wrongSource = { ...event(3, 300), source: "meter-b" };
  const wrongType = event(4, 300, device);
  const invalid = { ...event(5, 300), status: "rejected", value: null, reason: "虚构推送值不符" } as const;
  const rejectedIssue = { ...alert, subjectId: invalid.id, reason: invalid.reason };
  const pending = {
    ...streams,
    messages: [invalid, second, wrongSource, first, wrongType],
    alerts: [delayIssue(first), delayIssue(second), rejectedIssue],
  };
  assert.ok(validOverview(pending, "S1", true));
  const sample = replaySample(first);
  assert.ok(sample && matchingReceipt(pending, { kind: "messages", body: sample }, { ...first, replayed: true }, null));
  const timely = event(6, 300),
    later = event(7, 300);
  const full = {
    ...pending,
    messages: [later, ...pending.messages, timely],
    alerts: [delayIssue(first, timely), delayIssue(second, timely), rejectedIssue],
  };
  assert.ok(validOverview(full, "S1", true));
  for (const wrong of [wrongSource, wrongType, invalid, later, undefined]) {
    assert.ok(
      !validOverview(
        { ...full, alerts: [delayIssue(first, wrong), delayIssue(second, timely), rejectedIssue] },
        "S1",
        true,
      ),
    );
  }
  const html = renderToStaticMarkup(createElement(Alerts, { data: pending, openMessage: change, writer }));
  assert.match(html, /准备及时样例/);
  assert.match(html, /未恢复/);
  const monitor = renderToStaticMarkup(createElement(Alerts, { data: full, openMessage: change }));
  assert.match(monitor, /首条及时消息 demo-6/);
  assert.doesNotMatch(monitor, /准备及时样例|纠正推送/);
  const next = draftFor(pending, first);
  assert.equal(next.correctsId, null);
  assert.equal(next.occurredAt, stamp.at);
  assert.equal(next.source, first.source);
});

test("设备改版后纠正仍关联原单，保留接收快照和当前原值，换类同号及异站回执均拒绝", () => {
  const bad = { ...event(1, 300, device), value: null, status: "rejected", reason: "虚构推送值不符" } as const;
  const updated = { ...device, recordVersion: 2, value: "S1-MC-INV-B" };
  const snapshot = {
    ...streams,
    candidates: [site, updated],
    messages: [bad],
    alerts: [{ ...alert, subjectId: bad.id, reason: bad.reason }],
  };
  assert.ok(validOverview(snapshot, "S1", true));
  const draft = draftFor(snapshot, bad);
  assert.ok("recordId" in draft);
  assert.equal(draft.recordVersion, 2);
  assert.equal(draft.value, updated.value);
  assert.equal(draft.correctsId, bad.id);
  const fixed = { ...draft, messageNo: "demo-2", occurredAt: threshold };
  for (const patch of [
    { recordVersion: 1 },
    { value: device.value },
    { recordId: "S2-D1" },
    { source: "meter-b" },
    { messageNo: bad.messageNo },
  ]) {
    assert.ok("error" in sampleFor(snapshot, { ...fixed, ...patch }));
  }
  const other = draftFor(snapshot, undefined, "station");
  assert.ok("error" in sampleFor(snapshot, { ...other, messageNo: bad.messageNo }));
  const result = sampleFor(snapshot, fixed);
  assert.ok("body" in result);
  const req: Request = { kind: "messages", body: result.body };
  const receipt = { ...event(2, 300, updated), correctsId: bad.id, replayed: false };
  assert.ok(matchingReceipt(snapshot, req, receipt, null));
  for (const change of [
    { sequence: 1 },
    { recordVersion: 1 },
    { value: device.value },
    { stationId: "S2" },
    { correctsId: null },
    { occurredAt: late },
  ]) {
    assert.ok(!matchingReceipt(snapshot, req, { ...receipt, ...change }, null));
  }
  const html = renderToStaticMarkup(createElement(Messages, { data: snapshot, openMessage: change, writer }));
  assert.ok(html.includes(device.value) && html.includes(updated.value));
  assert.match(html, /已拒收，不留原值/);
  const accepted = event(1, 300, device);
  const revised = { ...snapshot, messages: [accepted], alerts: [] };
  const old = replaySample(accepted);
  assert.ok(old && allowed(revised, { kind: "messages", body: old }));
  assert.ok(matchingReceipt(revised, { kind: "messages", body: old }, { ...accepted, replayed: true }, null));
});

test("新版总览的旧电量不推测发生时间，按原格式重放和纠正，不能消除新电量延迟", () => {
  const legacy = {
    kind: "energy",
    occurredAt: null,
    receivedAt: stamp.at,
    delaySeconds: null,
    delayed: null,
    sequence: null,
  } as const;
  const old = { ...good, ...legacy };
  const timed: Message = {
    ...old,
    id: `m-${"6".repeat(32)}`,
    messageNo: "demo-late",
    correctsId: null,
    occurredAt: late,
    delaySeconds: 301,
    delayed: true,
    sequence: 1,
  };
  const snapshot = {
    ...streams,
    messages: [old, { ...bad, ...legacy }, timed],
    alerts: [...received.alerts, delayIssue(timed)],
  };
  assert.ok(validOverview(snapshot, "S1", true));
  const original = replaySample(old);
  assert.ok(original && !("kind" in original) && !("occurredAt" in original));
  assert.ok(matchingReceipt(snapshot, { kind: "messages", body: original }, { ...good, replayed: true }, null));
  const v = { ...streams, messages: [{ ...bad, ...legacy }], alerts: [alert] };
  const draft = draftFor(v, v.messages[0]);
  assert.ok("reading" in draft);
  const result = sampleFor(v, { ...draft, messageNo: good.messageNo, reading: "0" });
  assert.deepEqual(result, { body: original });
  assert.ok(
    "error" in sampleFor(v, { ...draft, kind: "energy", occurredAt: stamp.at, messageNo: "fix", reading: "0" }),
  );
  const updated = { ...snapshot, days: [{ ...day, version: 2, kwh: 0 }] };
  const html = renderToStaticMarkup(createElement(Messages, { data: updated, openMessage: change }));
  assert.match(html, /接收时站点电量 246 kWh/);
  assert.match(html, /当前日报 V2 · 0 kWh/);
  assert.match(html, /发生时间与延迟未记录/);
  assert.match(html, /0 kWh/);
});

test("坏读数按拒收处理，纠正保留原关联，必须换号并核对日报新版本", () => {
  const result = sampleFor(base, broken);
  assert.ok("body" in result && "kwh" in result.body);
  assert.equal(result.body.kwh, -1);
  const small = sampleFor(base, { ...broken, reading: "0.0000001" });
  assert.ok("body" in small && allowed(base, { kind: "messages", body: small.body }));
  assert.ok("error" in sampleFor(base, { ...broken, reading: "1.00000000000000000001" }));
  assert.ok("error" in sampleFor(rejected, { ...broken, reading: "72" }));
  assert.equal(replaySample(bad), null);
  assert.match(receiptText({ ...bad, replayed: false }), /已拒收/);
  const updated = { ...rejected, days: [{ ...day, kwh: 123, version: 2 }] };
  const correction = draftFor(updated, bad);
  assert.ok("reading" in correction);
  const draft = { ...correction, messageNo: good.messageNo, reading: "0" };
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
