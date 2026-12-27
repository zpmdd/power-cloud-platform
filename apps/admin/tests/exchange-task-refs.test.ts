import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { draftFor } from "../src/app/dashboard/records/_exchange/actions";
import { Messages } from "../src/app/dashboard/records/_exchange/monitor";
import {
  findCandidate,
  type Message,
  type Overview,
  validOverview,
} from "../src/app/dashboard/records/_exchange/protocol";
import assert from "node:assert/strict";
import test from "node:test";

// 虚构的本站概览，只在内存中读取。
const at = "2026-10-03T12:00:00+08:00";
const day = { date: "2026-10-03", version: 2, kwh: 280 };
const current = { kind: "inspection", recordId: "demo-order-10", recordVersion: 2, value: "assigned" } as const;
const overview: Overview = {
  stationId: "demo",
  simulation: true,
  maxRetries: 2,
  serverTime: at,
  delayThresholdSeconds: 300,
  candidates: [current],
  sources: ["meter-a"],
  subscribers: [],
  devices: [{ id: "demo-meter", name: "虚构电表" }],
  days: [day],
  defects: [],
  tasks: [{ id: current.recordId }],
  messages: [],
  subscriptions: [],
  publications: [],
  alerts: [],
  inbox: [],
};

function stamp(n: number) {
  return {
    id: `m-${String(n).padStart(32, "0")}`,
    stationId: overview.stationId,
    at,
    receivedAt: at,
    source: "meter-a",
    messageNo: `demo-${n}`,
    role: "operator",
    actorId: null,
    version: 1,
    status: "accepted",
    reason: null,
    correctsId: null,
  } as const;
}

function energy(n: number, taskId: string | null): Message {
  return {
    ...stamp(n),
    kind: "energy",
    occurredAt: null,
    delaySeconds: null,
    delayed: null,
    sequence: null,
    date: day.date,
    dailyVersion: day.version,
    dailyKwh: day.kwh,
    kwh: 42,
    deviceId: "demo-meter",
    defectId: null,
    taskId,
  };
}

function render(data: Overview) {
  assert.ok(validOverview(data, overview.stationId, true));
  return renderToStaticMarkup(createElement(Messages, { data, openMessage: () => undefined }));
}

test("原版总览保留电量的本站巡检原号和未关联选项", () => {
  const html = render({ ...overview, messages: [energy(1, current.recordId), energy(2, null)] });
  assert.match(html, /巡检 demo-order-10/);
  assert.match(html, /巡检 未关联/);
  const draft = draftFor(overview);
  assert.ok("taskId" in draft && draft.taskId === null);
});

test("已撤派工单按电量原号和巡检各版回看，新关联仍取当前工单", () => {
  const original = "demo-order-1";
  const inspection = [1, 3].map((recordVersion) => ({ recordId: original, recordVersion, value: "assigned" }));
  const messages = inspection.map(
    (ref, i): Message => ({
      ...stamp(i + 1),
      kind: "inspection",
      occurredAt: at,
      delaySeconds: 0,
      delayed: false,
      sequence: i + 1,
      ...ref,
      expectedValue: ref.value,
    }),
  );
  const data = {
    ...overview,
    messages: [...messages.toReversed(), energy(3, original)],
    withdrawnTaskRefs: { energy: [original], inspection },
  };
  const html = render(data);
  assert.match(html, /巡检 demo-order-1（已撤派，仅留原号）/);
  assert.equal(html.match(/工单已撤派，仅展示引用时的版本和状态/g)?.length, 2);
  for (const version of [1, 3]) {
    assert.ok(html.includes(`<p>demo-order-1</p><p>接收快照 V${version} · assigned</p>`));
  }
  assert.deepEqual(data.tasks, [{ id: current.recordId }]);
  assert.equal(findCandidate(data, "inspection", original), undefined);
  const draft = draftFor(data, undefined, "inspection");
  assert.ok(
    "recordId" in draft && draft.recordId === current.recordId && draft.recordVersion === current.recordVersion,
  );
});
