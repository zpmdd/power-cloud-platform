import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { AdjustableTask } from "../src/app/dashboard/tasks/_components/task-action";
import {
  canCheckWithdrawal,
  confirmed,
  withdrawalCheck,
  withdrawalReadback,
  withdrawalReceipt,
  withdrawalTarget,
} from "../src/app/dashboard/tasks/_components/withdrawal";
import { WithdrawalFacts } from "../src/app/dashboard/tasks/_components/withdrawal-dialog";
import { WorkRowMenu } from "../src/app/dashboard/tasks/_components/work-list";
import type { InspectionReading } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "fictional-station";
const title = "虚构图卡巡检";
const assignedAt = "2026-11-01T08:00:00+08:00";
const original = {
  stationId,
  id: "fictional-import",
  title,
  planId: "fictional-plan",
  planVersion: 2,
  workPlan: "虚构月度计划",
  cycle: "每月",
  plannedDate: "2026-11-03",
  version: 1,
  status: "assigned",
  result: "",
  answers: [],
  inspectionSnapshot: "a".repeat(64),
  inspectionItems: [
    {
      id: "color",
      standardId: "fictional-standard",
      standardVersion: 1,
      standardName: "虚构图卡标准",
      target: "示例图卡",
      name: "颜色",
      standard: "与图例一致",
      method: "目视",
      inputType: "text",
      options: [],
      example: "",
    },
  ],
  history: [{ action: "assign", role: "operator", at: assignedAt, note: title }],
} satisfies Omit<AdjustableTask, "taskRevision">;
const before = { plannedDate: original.plannedDate, plannedEndDate: original.plannedDate };
const after = { plannedDate: "2026-11-06", plannedEndDate: "2026-11-08" };
const imported: AdjustableTask = {
  ...original,
  ...after,
  version: 2,
  taskRevision: "b".repeat(64),
  history: [
    ...original.history,
    {
      action: "reschedule",
      role: "operator",
      at: "2026-11-02T09:00:00+08:00",
      note: "虚构改期",
      before,
      after,
    },
  ],
};

test("虚构巡检清单按本页唯一勾选核对单张派发来源及原号", () => {
  const first = { ...original, id: "fictional-single", workYear: "2026", occurrence: 1 };
  const task = { ...first, taskRevision: "c".repeat(64) };
  const target = withdrawalTarget([task], [imported, task], stationId);
  assert.equal(target, task);
  const check = withdrawalCheck(target, { task, original: first, candidate: true, source: "single" });
  assert.equal(check.original, first);
  const text = renderToStaticMarkup(createElement(WithdrawalFacts, { task: target, check }))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  assert.match(text, /首次派发 2026-11-01 08:00:00/);
  assert.match(text, /fictional-single · V1.*单张派发.*首派计划 2026-11-03 所选计划 2026-11-03\s*$/);
});

test("虚构维护行按本行原号核对导入首版和调期后的当前计划", () => {
  assert.ok(canCheckWithdrawal(imported, stationId));
  const button = renderToStaticMarkup(
    createElement(WorkRowMenu, {
      task: imported,
      changeLocked: false,
      locked: false,
      checkable: true,
      history: () => undefined,
      withdraw: () => undefined,
    }),
  );
  assert.match(button, /aria-label="更多操作 · fictional-import"/);
  assert.match(button, /aria-description="处理记录、核对撤派"/);
  const check = withdrawalCheck(imported, { task: imported, original, candidate: true, source: "import" });
  const text = renderToStaticMarkup(createElement(WithdrawalFacts, { task: imported, check }))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  assert.match(text, /fictional-import · V2.*导入派发.*首派计划 2026-11-03 所选计划 2026-11-06 至 2026-11-08/);
});

test("虚构留存版按原号串联首派、调期与末次原因，核对历史和有效清单", () => {
  const reason = "虚构计划合并";
  const updatedAt = "2026-11-02T10:00:00+08:00";
  assert.ok(confirmed({ reason, confirmedNotStarted: true, confirmedOfflineDrafts: true }));
  const saved: InspectionReading = {
    ...original,
    ...after,
    version: 3,
    readOnly: true,
    withdrawn: true,
    originalSchedule: before,
    history: [
      ...imported.history,
      { action: "withdraw", role: "operator", at: updatedAt, note: reason, before: after },
    ],
  };
  assert.ok(withdrawalReceipt(imported, original, reason, saved));
  assert.ok(withdrawalReadback(saved, { ...saved, assignedAt, updatedAt, submitCount: 0, returnCount: 0 }, []));
});
