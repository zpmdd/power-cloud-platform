import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { PageHeading } from "../src/app/dashboard/_components/controls";
import { inViewHint } from "../src/app/dashboard/_components/view-hint";
import { ExecutionGrid } from "../src/app/dashboard/inspections/execution";
import type { PlannedTask } from "../src/app/dashboard/plans/plan-dates";
import { answerValues, checkItems } from "../src/app/dashboard/tasks/_components/answers";
import { recordedPhotos, recordForSubmit } from "../src/app/dashboard/tasks/_components/inspection-record";
import { PlanFilter, taskYearDescription, workPlanOptions } from "../src/app/dashboard/tasks/_components/task-board";
import { TaskFacts, TaskItems } from "../src/app/dashboard/tasks/_components/work-fields";
import { WorkActionButton, WorkStationCell } from "../src/app/dashboard/tasks/_components/work-list";
import { workStatus } from "../src/app/dashboard/tasks/_components/work-task";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

const stationName = "虚构示例电站";
const task: PlannedTask = {
  id: "sample-task",
  title: "虚构巡检任务",
  stationId: "sample",
  status: "submitted",
  version: 2,
  planId: "sample-plan",
  planVersion: 1,
  plannedDate: "2027-05-01",
  plannedEndDate: "2027-05-31",
  cycle: "月",
  workPlan: "虚构月计划",
  result: "正常",
  history: [
    { action: "assign", role: "operator", at: "2027-04-29T10:00:00+08:00", note: "" },
    { action: "submit", role: "operator", at: "2027-05-01T10:00:00+08:00", note: "正常" },
  ],
};

test("虚构巡检清单有有效任务但筛选无匹配时，页头标明所选任务年度并保留取年规则", () => {
  const detail = taskYearDescription("value:2026", 11, 0, false);
  const html = renderToStaticMarkup(createElement(PageHeading, { title: "虚构巡检任务", detail }));
  assert.ok(html.includes("按任务年度筛选，未填写时按计划开始年筛选"));
  assert.ok(html.includes("当前筛选的任务年度为 2026"));
});

test("巡检审核重读后保留所选工作计划全名，改选或重置只列当前候选", () => {
  const name = "虚构月计划:分区一";
  const value = `value:${name}`;
  const current = [{ workPlan: "虚构周计划" }];
  const options = workPlanOptions("inspection-review", current, value);
  assert.deepEqual(options, [name, "虚构周计划"]);
  const html = renderToStaticMarkup(
    createElement(PlanFilter, {
      label: "工作计划",
      value,
      options,
      change: () => undefined,
      disabled: false,
      quoteNames: true,
    }),
  );
  assert.ok(html.includes(`title="「${name}」"`));
  assert.ok(html.includes(`>「${name}」</span>`));
  assert.deepEqual(workPlanOptions("inspection-review", current, "value:虚构周计划"), ["虚构周计划"]);
  assert.deepEqual(workPlanOptions("inspection-review", current, "all"), ["虚构周计划"]);
});

test("虚构巡检审核列表以站名格和审核按钮触发浮签，保留全文和任务编号", () => {
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(WorkStationCell, { name: stationName, review: true }),
      createElement(WorkActionButton, {
        entry: "inspection-review",
        taskId: task.id,
        label: "审核",
        onClick: () => undefined,
      }),
    ),
  );
  assert.match(html, /<td[^>]*data-slot="tooltip-trigger"/);
  assert.ok(html.includes(`>${stationName}</td>`));
  assert.match(html, /<button[^>]*data-slot="tooltip-trigger"[^>]*>.*审核<\/button>/);
  assert.ok(html.includes(`aria-label="审核 · ${task.id}"`));
  assert.doesNotMatch(html, /\stitle=/);
});

test("虚构巡检普通站名和审核列表的查看按钮沿用原生标题", () => {
  const cell = renderToStaticMarkup(createElement(WorkStationCell, { name: stationName, review: false }));
  const view = renderToStaticMarkup(
    createElement(WorkActionButton, {
      entry: "inspection-review",
      taskId: task.id,
      label: "查看",
      onClick: () => undefined,
    }),
  );
  assert.ok(cell.includes(`title="${stationName}"`));
  assert.ok(view.includes('title="查看"'));
  assert.ok(view.includes(`data-task="${task.id}"`));
});

test("虚构巡检新建和维护列表由查看按钮直接触发浮签，保留回焦编号和可访问名", () => {
  for (const entry of ["inspection-create", "inspection-maintain"] as const) {
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(WorkActionButton, { entry, taskId: task.id, label: "查看", onClick: () => undefined }),
      ),
    );
    assert.equal(html.match(/<button\b/g)?.length, 1);
    assert.match(html, /<button[^>]*data-slot="tooltip-trigger"[^>]*>.*查看<\/button>/);
    assert.ok(html.includes(`data-task="${task.id}"`));
    assert.ok(html.includes(`aria-label="查看 · ${task.id}"`));
    assert.doesNotMatch(html, /\stitle=/);
  }
});

test("虚构巡检维护行独立显示查看入口，保留上方提示通道并排除同格左侧空白", () => {
  const html = renderToStaticMarkup(
    createElement(WorkActionButton, {
      entry: "inspection-maintain",
      taskId: task.id,
      label: "查看",
      onClick: () => undefined,
    }),
  );
  assert.match(html, /<button[^>]*data-state="closed"[^>]*>查看<\/button>/);
  assert.equal(html.match(/data-slot="tooltip-trigger"/g)?.length, 1);
  assert.ok(html.includes(`data-task="${task.id}"`));
  assert.ok(html.includes(`aria-label="查看 · ${task.id}"`));
  assert.doesNotMatch(html, /\stitle=/);

  const button = { left: 20, top: 50, right: 92, bottom: 82 };
  const hint = { left: 30, top: 8, right: 82, bottom: 40 };
  assert.ok(inViewHint(40, 45, button, hint));
  assert.equal(inViewHint(13.5, 66, button, hint), false);
});

function renderFacts(current: PlannedTask, expectedStatus: string) {
  const html = renderToStaticMarkup(createElement(TaskFacts, { task: current, stationName }));
  assert.equal(workStatus(current), expectedStatus);
  assert.ok(html.includes(`>${expectedStatus}</dd>`));
  return html;
}

test("虚构巡检长方案号与版本占满详情末行余列，窄屏允许折行", () => {
  const planId = `demo-P-${"1234abcd".repeat(4)}`;
  const html = renderFacts({ ...task, planId, planVersion: 12 }, "待审核");
  const cell = html.match(/<div class="([^"]*)"><dt[^>]*>巡检方案<\/dt>/)?.[1];
  assert.ok(cell?.includes("col-span-full") && cell.includes("@3xl:col-span-2") && cell.includes("break-all"));
  assert.ok(html.includes(`>${planId} · V12</dd>`));
});

test("巡检详情使用任务所存的计划年度、起止日期和状态", () => {
  const record = recordForSubmit("2027-05-01T09:30", "2027-05-01T09:45:08", [null, "sample-meter"]);
  const photo = { id: "sample-a", name: "虚构全景", mime: "image/png" as const, size: 30 };
  const submission = {
    ...task.history[1],
    inspectionRecord: record,
    photos: [photo, { ...photo, id: "sample-b", name: "虚构仪表" }],
  };
  const html = renderFacts({ ...task, history: [task.history[0], submission] }, "执行完毕 · 待审核");
  assert.ok(html.includes("2027-05-01 09:30:00") && html.includes("2027-05-01 09:45:08"));
  assert.deepEqual(
    recordedPhotos(submission, "sample-meter").map((item) => item.id),
    ["sample-b"],
  );
  for (const value of [stationName, task.title, task.workPlan, "2027", "2027-05-01", "2027-05-31"])
    assert.ok(value && html.includes(value));
});

test("巡检详情与清单在归档后同时保留审核说明和基础状态", () => {
  renderFacts(
    {
      ...task,
      status: "archived",
      version: 3,
      history: [
        ...task.history,
        { action: "archive", role: "reviewer", at: "2027-05-02T10:00:00+08:00", note: "通过" },
      ],
    },
    "审核通过 · 已归档",
  );
});

test("巡检详情与清单优先显示已登记的未完成对象", () => {
  const inspectionRecord = {
    ...recordForSubmit("2027-05-01T09:30", "2027-05-01T09:45", []),
    objectCompletion: [{ itemId: "sample-meter", completed: false }],
  };
  renderFacts(
    { ...task, history: [task.history[0], { ...task.history[1], inspectionRecord }] },
    "有对象未完成 · 待审核",
  );
});

test("按原任务项目编号核对数值，查看标准只呈现示例", () => {
  const inspection = checkItems(
    [
      {
        id: "sample-value",
        standardId: "sample-standard",
        standardVersion: 1,
        standardName: "虚构巡检标准",
        target: "虚构仪表",
        name: "表计读数",
        standard: "记录读数",
        method: "目视",
        inputType: "number",
        options: [],
        example: "3.5",
      },
    ],
    answerValues([{ itemId: "sample-value", value: "2.5" }]),
  );
  const html = renderToStaticMarkup(createElement(TaskItems, { inspection, review: false }));
  assert.equal(inspection.answers[0].value, "2.5");
  assert.doesNotMatch(html, /填报结果|2\.5/);
  for (const value of ["虚构巡检标准", "表计读数", "目视", "数值", "3.5"]) assert.ok(html.includes(value));
});

test("执行统计按月展示总任务、审核归档、待审核和执行中", () => {
  const summary = {
    total: 10,
    executedCount: 8,
    returnedTaskCount: 1,
    returnCount: 1,
    executionRate: 80,
    archiveRate: 40,
    inProgressCount: 3,
    byStatus: { assigned: 2, submitted: 3, returned: 1, archived: 4 },
  };
  const html = renderToStaticMarkup(
    createElement(ExecutionGrid, {
      stationName,
      project: "虚构项目部",
      groups: [
        {
          taskType: "production",
          dateField: "startDate",
          summary,
          byMonth: [{ month: "2027-05", ...summary }],
        },
      ],
    }),
  );
  assert.match(html, /虚构项目部/);
  assert.match(html, /2027 年 5 月/);
  assert.match(html, /总任务.*已完成.*未审核.*执行中/);
  assert.match(html, />10<\/td><td>4<\/td><td>3<\/td><td>3<\/td>/);
});
