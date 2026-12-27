import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { statusRevision } from "../src/app/dashboard/plans/plan-data";
import type { PlannedTask } from "../src/app/dashboard/plans/plan-dates";
import { WorkTabs } from "../src/app/dashboard/tasks/_components/work-tabs";
import { matchesWorkTask, workStatus, workTitle, workYear } from "../src/app/dashboard/tasks/_components/work-task";
import assert from "node:assert/strict";
import test from "node:test";

const task: PlannedTask = {
  id: "sample-one",
  title: "虚构设备巡检",
  stationId: "example",
  status: "submitted",
  version: 2,
  planId: "sample-plan",
  plannedDate: "2027-05-01",
  plannedEndDate: "2027-05-31",
  result: "正常",
  history: [
    { action: "assign", role: "operator", at: "2027-04-30T10:00:00+08:00", note: "" },
    {
      action: "submit",
      role: "operator",
      at: "2027-05-05T10:00:00+08:00",
      note: "正常",
      inspectionRecord: { start: "2027-05-05T09:00:00", end: "2027-05-05T09:45:00" },
    },
  ],
};

test("巡检工作台按入口初始化年度，按计划期和提交记录展示任务", () => {
  assert.equal(workYear("inspection-create", "2027-05"), "2027");
  assert.equal(workYear("inspection-maintain", "2027-05"), "2027");
  assert.equal(workYear("inspection-review", "2027-05"), "");
  assert.equal(workTitle(task), "虚构设备巡检【2027年5月】");
  assert.ok(matchesWorkTask(task, "2027-05-31"));
  assert.ok(matchesWorkTask(task, "#sample-one"));
  assert.equal(workStatus(task), "执行完毕 · 待审核");
  const submit = task.history[1];
  assert.equal(
    workStatus({
      ...task,
      history: [
        task.history[0],
        {
          ...submit,
          inspectionRecord: {
            ...submit.inspectionRecord,
            objectCompletion: [{ itemId: "sample-1", completed: false }],
          },
        },
      ],
    }),
    "有对象未完成 · 待审核",
  );
  assert.equal(
    workStatus({
      ...task,
      status: "archived",
      version: 3,
      history: [
        ...task.history,
        { action: "archive", role: "reviewer", at: "2027-05-06T12:00:00+08:00", note: "通过" },
      ],
    }),
    "审核通过 · 已归档",
  );
});

test("同名巡检查看页签保留列表，当前单和关闭入口使用完整编号", () => {
  const current = { ...task, id: "sample-two", plannedDate: "2027-05-31" };
  const html = renderToStaticMarkup(
    createElement(WorkTabs, {
      listTitle: "新建任务列表",
      tabs: [task, current],
      current,
      locked: false,
      title: () => "查看详情",
      select: () => undefined,
      close: () => undefined,
      list: "虚构任务列表",
      detail: "虚构当前任务详情",
    }),
  );
  assert.match(html, /新建任务列表/);
  assert.match(html, /关闭查看详情 · #sample-one/);
  assert.match(html, /关闭查看详情 · #sample-two/);
  assert.match(html, /虚构任务列表/);
  assert.match(html, /查看详情 · 虚构设备巡检【2027-05-31】.*#sample-two · V2.*虚构当前任务详情/);
});

test("方案启用沿用所见版本和引用，核对下一版回执", () => {
  const original = {
    version: 2,
    workPlan: "虚构月计划",
    cycle: "每月",
    bindings: [{ id: "sample-standard", version: 4 }],
    enabled: false,
  };
  const revision = statusRevision({ ...original, id: task.planId, name: task.title, stationId: task.stationId });
  assert.deepEqual(revision.body, { ...original, enabled: true });
  assert.deepEqual(revision.expectedPlan, { ...original, enabled: true, id: task.planId, version: 3 });
});
