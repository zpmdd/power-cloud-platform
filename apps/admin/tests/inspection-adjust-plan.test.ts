import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { PlanChangeFields } from "../src/app/dashboard/tasks/_components/reschedule-dialog";
import {
  type AdjustableTask,
  canAdjustPlan,
  matchesPlanChange,
  type PlanChange,
  planChangeProblem,
} from "../src/app/dashboard/tasks/_components/task-action";
import { WorkRowMenu } from "../src/app/dashboard/tasks/_components/work-list";
import assert from "node:assert/strict";
import test from "node:test";

const original = { plannedDate: "2026-11-01", plannedEndDate: "2026-11-01" };
const task: AdjustableTask = {
  id: "demo-inspection",
  stationId: "demo",
  title: "虚构图卡巡检",
  planId: "demo-plan",
  planVersion: 3,
  workPlan: "虚构工作计划",
  cycle: "每月",
  occurrence: 2,
  plannedDate: original.plannedDate,
  status: "assigned",
  version: 1,
  taskRevision: "a".repeat(64),
  inspectionSnapshot: "b".repeat(64),
  inspectionItems: [
    {
      id: "demo-card:2:1",
      standardId: "demo-card",
      standardVersion: 2,
      standardName: "虚构图卡标准",
      name: "颜色",
      target: "图卡",
      standard: "与图例一致",
      method: "目视",
      inputType: "text",
      options: [],
      example: "",
    },
  ],
  result: "",
  answers: [],
  history: [{ action: "assign", role: "operator", at: "2026-10-15T08:00:00+08:00", note: "虚构图卡巡检" }],
};

const change: PlanChange = {
  plannedDate: "2027-12-31",
  plannedEndDate: "2028-01-02",
  reason: "虚构排期调整",
  confirmedNotStarted: true,
  confirmedOfflineDrafts: true,
};

test("虚构巡检初次调整保留原计划，日期未变时不重复显示新计划", () => {
  const html = renderToStaticMarkup(
    createElement(PlanChangeFields, {
      task,
      value: {
        plannedDate: task.plannedDate,
        plannedEndDate: "",
        reason: "",
        confirmedNotStarted: false,
        confirmedOfflineDrafts: false,
      },
      change: () => undefined,
    }),
  );
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /原计划 2026-11-01 新开始日期/);
  assert.doesNotMatch(text, /新计划 \d{4}-/);
  assert.match(html, /新开始日期.*新结束日期.*调整原因/);
});

test("维护行更多菜单标明本单调整计划，业务年度和原计划日期分别展示", () => {
  const button = renderToStaticMarkup(
    createElement(WorkRowMenu, {
      task,
      changeLocked: false,
      locked: false,
      adjust: () => undefined,
      history: () => undefined,
    }),
  );
  assert.match(button, /aria-label="更多操作 · demo-inspection"/);
  assert.match(button, /aria-description="调整计划、处理记录"/);
  assert.match(button, /aria-haspopup="menu"[^>]*>更多<\/button>/);
  const fields = renderToStaticMarkup(
    createElement(PlanChangeFields, {
      task: { ...task, ...original, workYear: "2027" },
      value: { ...change, confirmedNotStarted: false, confirmedOfflineDrafts: false },
      change: () => undefined,
    }),
  );
  const text = fields.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /巡检次数 2 派单日 2026-10-15 业务年度 2027 原计划 2026-11-01 新计划 2027-12-31 至 2028-01-02/);
  assert.match(fields, /min="2027-01-01" max="2027-12-31".*value="2028-01-02"/);
  assert.equal(fields.match(/type="checkbox"/g)?.length, 2);
  assert.match(fields, /尚未开工.*离线草稿.*不代表终端已回执/);
});

test("新开始日按业务年度，跨年结束的原号回执保留首派及标准", () => {
  const issued = { ...task, workYear: "2027" };
  assert.ok(canAdjustPlan(issued, task.stationId));
  assert.equal(planChangeProblem(issued, change), undefined);
  const after = { plannedDate: change.plannedDate, plannedEndDate: change.plannedEndDate };
  assert.ok(
    matchesPlanChange(
      issued,
      {
        ...issued,
        ...after,
        version: 2,
        taskRevision: "c".repeat(64),
        history: [
          ...issued.history,
          {
            action: "reschedule",
            role: "operator",
            at: "2026-10-16T08:00:00+08:00",
            note: change.reason,
            before: original,
            after,
          },
        ],
      },
      change,
    ),
  );
});

test("未存业务年度按原开始年，连续调整回到同日简写", () => {
  const span = { plannedDate: "2026-12-31", plannedEndDate: "2027-01-02" };
  const prior: AdjustableTask = {
    ...task,
    ...span,
    version: 2,
    taskRevision: "c".repeat(64),
    history: [
      ...task.history,
      {
        action: "reschedule",
        role: "operator",
        at: "2026-10-16T08:00:00+08:00",
        note: change.reason,
        before: original,
        after: span,
      },
    ],
  };
  const single = { ...change, plannedDate: "2026-12-21", plannedEndDate: "", reason: "虚构计划提前" };
  assert.equal(planChangeProblem(prior, single), undefined);
  assert.ok(
    matchesPlanChange(
      prior,
      {
        ...task,
        plannedDate: single.plannedDate,
        version: 3,
        taskRevision: "d".repeat(64),
        history: [
          ...prior.history,
          {
            action: "reschedule",
            role: "operator",
            at: "2026-10-17T08:00:00+08:00",
            note: single.reason,
            before: span,
            after: { plannedDate: single.plannedDate, plannedEndDate: single.plannedDate },
          },
        ],
      },
      single,
    ),
  );
});
