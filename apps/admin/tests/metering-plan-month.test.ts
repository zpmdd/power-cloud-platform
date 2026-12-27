import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { PlanVersions } from "../src/app/dashboard/metering/plan-detail";
import { matchesPlanYear, selectedPlan } from "../src/app/dashboard/metering/plan-list";
import { type PlanKind, planLines, planTable } from "../src/app/dashboard/metering/plan-rows";
import { confirmedPlanChange, type PlanTrace, planMode } from "../src/app/dashboard/metering/plan-trace";
import assert from "node:assert/strict";
import test from "node:test";

const site = { id: "example", name: "虚构电站", capacityMW: 1 };
const period = "2032-05";
const year = "2032";
const role = "operator" as const;
const first = { version: 1, role, reason: "虚构首录", at: "2032-04-01T00:00:00Z", values: { kwh: 0 } };
const withdrawal = {
  version: 1,
  role,
  reason: "虚构撤回依据",
  at: "2032-04-02T00:00:00Z",
  action: "withdraw" as const,
  before: { kwh: 0 },
  after: null,
};

function original(source: PlanKind): PlanTrace {
  return {
    stationId: site.id,
    period,
    source,
    supportsWithdrawalAndReentry: true,
    manualHistoryVerified: true,
    withdrawalCandidate: true,
    originalKwh: 0,
    latestVersion: 1,
    activeVersion: 1,
    activeKwh: 0,
    firstVersion: 1,
    firstKwh: 0,
    reentryOf: null,
    lastWithdrawal: null,
    versions: [first],
    events: [],
  };
}

function retained(source: PlanKind): PlanTrace {
  return {
    ...original(source),
    activeVersion: null,
    activeKwh: null,
    firstVersion: null,
    firstKwh: null,
    withdrawalCandidate: false,
    reentryOf: 1,
    lastWithdrawal: withdrawal,
    events: [withdrawal],
  };
}

function lines(value: number | null) {
  const metrics = (planKwh: number | null, other: number | null) => ({
    generation: { planKwh },
    export: { planKwh: other },
  });
  return planLines(site, year, {
    stationId: site.id,
    year,
    months: Array.from({ length: 12 }, (_, i) => ({
      month: `${year}-${String(i + 1).padStart(2, "0")}`,
      metrics: i === 4 ? metrics(value, 10) : metrics(null, null),
      generationPlanVersion: i === 4 && value !== null ? 1 : 0,
      exportPlanVersion: i === 4 ? 1 : null,
    })),
    total: { metrics: metrics(value, 10) },
    planNotes: { generation: { version: 2, note: "虚构年度备注" }, export: { version: 0, note: null } },
  });
}

test("虚构年表本页单选定位发电零计划，最后一月留痕保留备注和上网计划", () => {
  const before = lines(0);
  const after = lines(null);
  const row = selectedPlan([before[0]], before);
  assert.equal(row, before[0]);
  assert.equal(row?.months[4].kwh, 0);
  assert.equal(matchesPlanYear(before, after, retained("generation")), true);
  const { rows, incomplete } = planTable([after], { year, kind: "all" });
  assert.deepEqual(rows, [after[1]]);
  assert.equal(incomplete[0].annualNote?.note, "虚构年度备注");
});

test("虚构发电原月从初填到零值首版和撤回依据分别可辨", () => {
  const before = original("generation");
  const empty = {
    ...before,
    versions: [],
    manualHistoryVerified: false,
    withdrawalCandidate: false,
    originalKwh: null,
    activeVersion: null,
    activeKwh: null,
    firstVersion: null,
    firstKwh: null,
    latestVersion: 0,
  };
  const after = retained("generation");
  assert.equal(planMode(empty), "initial");
  assert.equal(planMode(before), "withdraw");
  const receipt = { ...withdrawal, stationId: site.id, period, source: before.source };
  assert.equal(confirmedPlanChange(before, { action: "withdraw" }, receipt.reason, receipt, after), true);
  assert.equal(planMode(after), "reentry");
  const html = renderToStaticMarkup(createElement(PlanVersions, { history: after, unit: "kWh" }));
  assert.match(html, /末版已撤回，尚未重录/);
  assert.match(html, /撤回 V1 · 0 kWh/);
});

test("虚构上网原月同值重录承接撤回版，按新段首版展示实报零", () => {
  const before = retained("export");
  const entry = { version: 2, role, reason: "虚构重录依据", at: "2032-04-03T00:00:00Z" };
  const event = { ...entry, action: "reentry" as const, reentryOf: 1, before: null, after: { kwh: 0 } };
  const receipt = { ...event, stationId: site.id, period, source: before.source };
  const after: PlanTrace = {
    ...original("export"),
    latestVersion: 2,
    activeVersion: 2,
    firstVersion: 2,
    lastWithdrawal: withdrawal,
    events: [withdrawal, event],
    versions: [first, { ...entry, values: event.after }],
  };
  assert.equal(confirmedPlanChange(before, { action: "reentry", kwh: 0 }, entry.reason, receipt, after), true);
  const html = renderToStaticMarkup(createElement(PlanVersions, { history: after, unit: "kWh" }));
  assert.match(html, /重录首版（承接 V1 撤回）/);
  assert.match(html, /本段首版 V2 · 0 kWh/);
  assert.match(html, /虚构撤回依据/);
});
