import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ExecutionGrid } from "../src/app/dashboard/inspections/execution";
import type { PlannedTask } from "../src/app/dashboard/plans/plan-dates";
import { answerValues, checkItems } from "../src/app/dashboard/tasks/_components/answers";
import { recordedPhotos, recordForSubmit } from "../src/app/dashboard/tasks/_components/inspection-record";
import { TaskFacts, TaskItems } from "../src/app/dashboard/tasks/_components/work-fields";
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

test("巡检详情使用任务所存的计划年度、起止日期和状态", () => {
  const record = recordForSubmit("2027-05-01T09:30", "2027-05-01T09:45:08", [null, "sample-meter"]);
  const photo = { id: "sample-a", name: "虚构全景", mime: "image/png" as const, size: 30 };
  const submission = {
    ...task.history[1],
    inspectionRecord: record,
    photos: [photo, { ...photo, id: "sample-b", name: "虚构仪表" }],
  };
  const html = renderToStaticMarkup(
    createElement(TaskFacts, { task: { ...task, history: [task.history[0], submission] }, stationName }),
  );
  assert.ok(html.includes("2027-05-01 09:30:00") && html.includes("2027-05-01 09:45:08"));
  assert.deepEqual(
    recordedPhotos(submission, "sample-meter").map((item) => item.id),
    ["sample-b"],
  );
  for (const value of [stationName, task.title, task.workPlan, "2027", "2027-05-01", "2027-05-31", "待审核"])
    assert.ok(value && html.includes(value));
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
