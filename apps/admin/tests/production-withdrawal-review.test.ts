import type { Plan, ProductionTask } from "../src/app/dashboard/production/production";
import {
  withdrawalCheck,
  withdrawalReadback,
  withdrawalReceipt,
  withdrawalTarget,
} from "../src/app/dashboard/production/withdrawal";
import assert from "node:assert/strict";
import test from "node:test";

const plan: Plan = {
  id: "demo-plan",
  stationId: "demo",
  name: "虚构月度方案",
  title: "虚构资料复核",
  category: "资料",
  cycle: "月度",
  months: [4, 5],
  description: "虚构示例",
  items: [{ id: "record", type: "text", label: "虚构记录" }],
  version: 2,
};
const initial = { startDate: "2026-04-29", endDate: "2026-04-30" };
const current = { startDate: "2026-05-01", endDate: "2026-05-02" };
const snapshot = { planVersion: plan.version, description: plan.description, project: "虚构项目部" };
const original: ProductionTask = {
  ...initial,
  ...snapshot,
  id: `prod-${"a".repeat(32)}`,
  stationId: plan.stationId,
  planId: plan.id,
  planName: plan.name,
  title: plan.title,
  category: plan.category,
  cycle: plan.cycle,
  items: plan.items,
  version: 1,
  status: "assigned",
  result: "",
  itemResults: {},
  history: [{ ...snapshot, action: "assign", role: "operator", note: plan.name, at: "2026-04-20T08:00:00+08:00" }],
};
const scheduled: ProductionTask = {
  ...original,
  ...current,
  version: 2,
  history: [
    ...original.history,
    {
      action: "reschedule",
      role: "operator",
      note: "虚构调整",
      at: "2026-04-21T08:00:00+08:00",
      before: initial,
      after: current,
    },
  ],
};
const row = { ...scheduled, taskRevision: "a".repeat(64) };
const other = { ...original, id: `prod-${"b".repeat(32)}`, taskRevision: "b".repeat(64) };

test("虚构直派单按本页选中的原号核对首派与现计划", () => {
  const selected = withdrawalTarget([row], [other, structuredClone(row)], plan.stationId);
  assert.ok(selected);
  assert.equal(selected.id, row.id);
  const check = withdrawalCheck(selected, { task: structuredClone(row), original, candidate: true });
  assert.equal(check.source, "本站普通单张直派");
  assert.equal(check.original?.startDate, initial.startDate);
  assert.equal(selected.startDate, current.startDate);
});

test("虚构留存末版与原号履历、清单及方案计数对应", () => {
  const reason = "虚构重复安排";
  const saved: ProductionTask = {
    ...scheduled,
    version: 3,
    readOnly: true,
    withdrawn: true,
    originalSchedule: initial,
    history: [
      ...scheduled.history,
      { action: "withdraw", role: "operator", note: reason, before: current, at: "2026-04-22T08:00:00+08:00" },
    ],
  };
  assert.ok(withdrawalReceipt(row, original, reason, saved));
  const counts = { issued: 2, effective: 1, withdrawn: 1, executed: 0 };
  const verified = withdrawalReadback(saved, structuredClone(saved), [other], plan, {
    stationId: plan.stationId,
    planId: plan.id,
    tasks: [other, structuredClone(saved)],
    counts,
  });
  assert.deepEqual(verified?.counts, counts);
  assert.equal(verified?.task.id, original.id);
  assert.equal(verified?.task.version, 3);
  assert.deepEqual(
    verified?.tasks.map((item) => item.id),
    [other.id],
  );
});
