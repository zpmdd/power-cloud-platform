import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { InspectionTimeline } from "../src/app/dashboard/inspections/history";
import type { Inspection } from "../src/app/dashboard/inspections/inspection";
import { RecordBody } from "../src/app/dashboard/records/record-detail";
import { latestRecord } from "../src/app/dashboard/tasks/_components/inspection-record";
import { matchesTaskAction } from "../src/app/dashboard/tasks/_components/task-action";
import { Timeline } from "../src/app/dashboard/tasks/_components/task-detail";
import { taskIssue } from "../src/app/dashboard/tasks/_components/task-history";
import { workStatus } from "../src/app/dashboard/tasks/_components/work-task";
import type { Task } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const assignment = { action: "assign", role: "operator", at: "2026-11-09T10:00:00+08:00", note: "虚构派单" } as const;
const single = { plannedDate: "2026-11-15", plannedEndDate: "2026-11-15" };
const span = { plannedDate: "2026-12-31", plannedEndDate: "2027-01-02" };
const final = { plannedDate: "2026-12-21", plannedEndDate: "2026-12-21" };
const task: Task & Inspection = {
  id: "demo-task",
  title: "虚构图卡巡检",
  stationId: "demo",
  planId: "demo-plan",
  planVersion: 2,
  workYear: "2026",
  plannedDate: final.plannedDate,
  status: "assigned",
  version: 3,
  assignedAt: assignment.at,
  updatedAt: "2026-11-11T10:00:00+08:00",
  submitCount: 0,
  returnCount: 0,
  result: "",
  answers: [],
  inspectionItems: [
    {
      id: "color",
      standardId: "demo-standard",
      standardVersion: 4,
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
  history: [
    assignment,
    {
      action: "reschedule",
      role: "operator",
      at: "2026-11-10T02:00:00Z",
      note: "虚构窗口调整",
      before: single,
      after: span,
    },
    {
      action: "reschedule",
      role: "operator",
      at: "2026-11-11T10:00:00+08:00",
      note: "虚构窗口提前",
      before: span,
      after: final,
    },
  ],
};

test("连续调期回读原项目和跨年计划，同日结束简写仍为待填报", () => {
  assert.equal(taskIssue(task), undefined);
  assert.equal(workStatus(task), "待填报");
  assert.equal(latestRecord(task), undefined);
  const history = renderToStaticMarkup(createElement(InspectionTimeline, { task }));
  const record = renderToStaticMarkup(createElement(RecordBody, { record: task }));
  for (const html of [renderToStaticMarkup(createElement(Timeline, { task })), history, record]) {
    assert.equal(html.match(/调整计划日期/g)?.length, 2);
    assert.match(html, /运行员[\s\S]*2026-11-10 10:00:00/);
    assert.match(html, /原计划 2026-11-15 至 2026-11-15\n调整为 2026-12-31 至 2027-01-02\n调期原因 · 虚构窗口调整/);
    assert.match(html, /原计划 2026-12-31 至 2027-01-02\n调整为 2026-12-21 至 2026-12-21\n调期原因 · 虚构窗口提前/);
  }
  assert.match(history, /提交 0 次[\s\S]*尚未提交[\s\S]*派单项目[\s\S]*虚构图卡标准 · V4/);
  assert.match(record, /派单时间 · 2026-11-09 10:00:00.*计划日期 · 2026-12-21.*虚构图卡标准 V4.*未填报/);
});

test("调期后的填报和退回仍按原项目和实际提交轮次读取", () => {
  const answers = [{ itemId: "color", value: "蓝色" }];
  const submitted: Task & Inspection = {
    ...task,
    version: 4,
    status: "submitted",
    submitCount: 1,
    updatedAt: "2026-12-21T09:00:00+08:00",
    result: "虚构图卡记录",
    answers,
    history: [
      ...task.history,
      { action: "submit", role: "operator", at: "2026-12-21T09:00:00+08:00", note: "虚构图卡记录", answers },
    ],
  };
  const returned: Task & Inspection = {
    ...submitted,
    version: 5,
    status: "returned",
    returnCount: 1,
    updatedAt: "2026-12-21T10:00:00+08:00",
    history: [
      ...submitted.history,
      { action: "return", role: "reviewer", at: "2026-12-21T10:00:00+08:00", note: "虚构补充意见" },
    ],
  };
  assert.equal(taskIssue(returned), undefined);
  assert.ok(matchesTaskAction(submitted, returned, "reviewer", "return", "虚构补充意见"));
  const html = renderToStaticMarkup(createElement(InspectionTimeline, { task: returned }));
  assert.match(html, /已退回[\s\S]*第 1 次提交.*蓝色.*退回补充.*虚构补充意见/);
});

test("无日期的旧文字巡检单仍显示首派记录", () => {
  const legacy: Task = {
    id: "demo-old",
    title: "虚构文字单",
    planId: "demo-plan",
    stationId: "demo",
    status: "assigned",
    result: "",
    version: 1,
    history: [assignment],
  };
  assert.equal(taskIssue(legacy), undefined);
  assert.match(renderToStaticMarkup(createElement(Timeline, { task: legacy })), /生成任务.*虚构派单/);
});
