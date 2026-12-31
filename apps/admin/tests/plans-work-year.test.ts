import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { hasAssignmentDraft } from "../src/app/dashboard/plans/assign";
import { assignmentFields, type PlannedTask } from "../src/app/dashboard/plans/plan-dates";
import { overlapsPeriod } from "../src/app/dashboard/tasks/_components/plan-period";
import { TaskFacts } from "../src/app/dashboard/tasks/_components/work-fields";
import { WorkTabs } from "../src/app/dashboard/tasks/_components/work-tabs";
import { matchesWorkTask, taskYear, workTitle } from "../src/app/dashboard/tasks/_components/work-task";
import assert from "node:assert/strict";
import test from "node:test";

const task: PlannedTask = {
  id: "sample-first",
  stationId: "sample",
  planId: "sample-plan",
  title: "虚构巡检",
  plannedDate: "2027-01-02",
  version: 1,
  status: "assigned",
  result: "",
  history: [{ action: "assign", role: "operator", at: "2027-01-01T10:00:00+08:00", note: "" }],
};

test("虚构巡检任务仅在生成窗打开且仍有临填日期、年度或次数时确认放弃", () => {
  assert.equal(hasAssignmentDraft(true, "", "", "", ""), false);
  assert.ok(hasAssignmentDraft(true, "2027-01-02", "", "", ""));
  assert.ok(hasAssignmentDraft(true, "", "2027-01-03", "", ""));
  assert.ok(hasAssignmentDraft(true, "", "", "2026", ""));
  assert.ok(hasAssignmentDraft(true, "", "", "", "2"));
  assert.equal(hasAssignmentDraft(false, "2027-01-02", "2027-01-03", "2026", "2"), false);
});

test("同日两次任务按录入年度和次数检索，详情页签保留各自的次数与编号", () => {
  const first = { ...task, ...assignmentFields("2026", "1").fields };
  const second = { ...task, id: "sample-second", ...assignmentFields("2026", "2").fields };
  const tabs = [first, second];
  assert.equal(taskYear(second), "2026");
  assert.ok(overlapsPeriod(second, "2027-01-01", "2027-01-31"));
  assert.deepEqual(
    tabs.filter((item) => matchesWorkTask(item, "第2次")),
    [second],
  );
  assert.equal(workTitle(second), "虚构巡检【2027-01-02】第2次");
  const html = renderToStaticMarkup(
    createElement(WorkTabs, {
      listTitle: "新建任务列表",
      tabs,
      current: second,
      locked: false,
      title: () => "查看详情",
      select: () => undefined,
      close: () => undefined,
      list: "虚构任务列表",
      detail: createElement(TaskFacts, { task: second, stationName: "虚构电站" }),
    }),
  );
  assert.match(html, /第1次 · #sample-first/);
  assert.match(html, /第2次 · #sample-second/);
  assert.match(html, /任务详情.*年度<\/dt><dd[^>]*>2026<\/dd>.*工作任务<\/dt><dd[^>]*>虚构巡检【2027-01-02】第2次/);
});

test("未填年度与次数时沿用原有计划期，整月任务按计划开始年筛选", () => {
  assert.deepEqual(assignmentFields("", "").fields, {});
  const monthly = { ...task, plannedDate: "2027-01-01", plannedEndDate: "2027-01-31" };
  assert.equal(taskYear(monthly), "2027");
  assert.equal(workTitle(monthly), "虚构巡检【2027年1月】");
  assert.ok(matchesWorkTask(monthly, "2027-01-31"));
});
