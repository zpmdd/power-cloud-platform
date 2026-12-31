import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { WithdrawalImpact } from "../src/app/dashboard/daily/daily-withdrawal";
import { TraceHistory } from "../src/app/dashboard/metering/daily-history";
import { canWithdraw, confirmedChange, type DailyTrace, fillMode } from "../src/app/dashboard/metering/daily-trace";
import type { Reading } from "../src/app/dashboard/metering/metering";
import { ChangeList } from "../src/app/dashboard/metering/reading-dialog";
import assert from "node:assert/strict";
import test from "node:test";

const key = { stationId: "demo-station", period: "2032-05-01", source: "independent" as const };
const blank = {
  exportKwh: null,
  importKwh: null,
  auxiliaryKwh: null,
  curtailedKwh: null,
  faultLossKwh: null,
  limited: null,
};
const empty: DailyTrace = {
  ...key,
  supportsWithdrawalAndReentry: true,
  latestVersion: 0,
  activeVersion: null,
  firstVersion: null,
  manualHistoryVerified: false,
  withdrawalCandidate: false,
  reentryOf: null,
  versions: [],
  events: [],
};
const values = { ...blank, exportKwh: 0, importKwh: 2.3, limited: false, details: { weather: "虚构晴天" } };
const first = { version: 1, role: "operator" as const, reason: "虚构首录", at: "2032-05-02T09:00:00+08:00", values };
const active: DailyTrace = {
  ...empty,
  latestVersion: 1,
  activeVersion: 1,
  firstVersion: 1,
  manualHistoryVerified: true,
  withdrawalCandidate: true,
  versions: [first],
};
const generation: Reading = { ...blank, date: key.period, version: null, generationVersion: 3, generationKwh: 0 };
const row = { ...generation, ...values, version: 1 };
const withdrawn = {
  ...key,
  role: "operator" as const,
  action: "withdraw" as const,
  version: 1,
  reason: "虚构整日误录",
  at: "2032-05-02T10:00:00+08:00",
};
const retained: DailyTrace = {
  ...empty,
  latestVersion: 1,
  manualHistoryVerified: true,
  reentryOf: 1,
  versions: [first],
  events: [{ ...withdrawn, before: values, after: null }],
};

test("虚构原日初填与有效独立版分开，实报零、十分位和未限电照实展示", () => {
  assert.equal(fillMode(empty), "initial");
  assert.ok(canWithdraw(active, row));
  const history = renderToStaticMarkup(createElement(TraceHistory, { trace: active, unit: "kWh" }));
  assert.match(history, /<details[^>]*><summary[^>]*>当前 V1 · 本段首版<\/summary>.*虚构首录/);
  assert.equal(history.match(/V1/g)?.length, 1);
  assert.match(history, /首版.*上网电量.*>0<.*下网电量.*>2\.3<.*未限电.*虚构晴天/);
});

test("虚构撤回留痕按原版核对，保留同日发电零值或无有效行时按日查阅", () => {
  assert.equal(fillMode(retained), "reentry");
  assert.ok(
    confirmedChange(active, { action: "withdraw", day: row }, withdrawn.reason, withdrawn, retained, generation),
  );
  const standalone = { ...row, generationVersion: null, generationKwh: null };
  assert.ok(confirmedChange(active, { action: "withdraw", day: standalone }, withdrawn.reason, withdrawn, retained));
  const kept = renderToStaticMarkup(createElement(WithdrawalImpact, { row, unit: "kWh" }));
  assert.match(kept, /V3 · 0 kWh.*原版留痕可查.*发电记录保留，列表按原限电条件刷新/);
  const removed = renderToStaticMarkup(createElement(WithdrawalImpact, { row: standalone, unit: "kWh" }));
  assert.match(removed, /同日发电日报保持不变 · 未填.*日值和明细全部恢复未填.*原版留痕可查.*退出有效清单/);
  const history = renderToStaticMarkup(createElement(TraceHistory, { trace: retained, unit: "kWh" }));
  assert.match(history, /原末版 V1 · 当前未填/);
  assert.match(history, /已撤回.*虚构晴天.*撤回 V1 后独立日报未填.*虚构整日误录/);
});

test("虚构重录依据指向撤回末版，空白起填的新首版仅有零值和空明细", () => {
  const fresh = { ...blank, exportKwh: 0 };
  const receipt = {
    ...withdrawn,
    action: "reentry" as const,
    version: 2,
    reentryOf: 1,
    reason: "虚构重新核对",
    at: "2032-05-02T11:00:00+08:00",
  };
  const current: DailyTrace = {
    ...active,
    latestVersion: 2,
    activeVersion: 2,
    firstVersion: 2,
    versions: [first, { ...receipt, values: fresh }],
    events: [...retained.events, { ...receipt, before: null, after: fresh }],
  };
  const day = { ...generation, ...fresh, version: 2 };
  assert.ok(
    confirmedChange(
      retained,
      { action: "reentry", day: generation, values: { ...fresh, details: {} } },
      receipt.reason,
      receipt,
      current,
      day,
    ),
  );
  assert.ok(canWithdraw(current, day));
  const summary = renderToStaticMarkup(
    createElement(ChangeList, {
      changes: [{ ...receipt, before: null, after: fresh }],
      unit: "kWh",
      independent: true,
    }),
  );
  assert.match(summary, /V2 · 本段首版/);
  const history = renderToStaticMarkup(createElement(TraceHistory, { trace: current, unit: "kWh" }));
  assert.match(history, /本段首版 V2.*重录（承接 V1 撤回）.*重录前未填.*日报明细.*未填.*V1 · 首版.*虚构晴天/);
});
