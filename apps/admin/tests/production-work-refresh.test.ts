import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { Filter, ProjectFilter } from "../src/app/dashboard/production/filters";
import { workPlanId } from "../src/app/dashboard/production/plan-directory";
import { emptyPlanFilters, type Plan, type ProductionTask } from "../src/app/dashboard/production/production";
import { type TaskSearch, taskFilterOptions, taskListQuery } from "../src/app/dashboard/production/task-list";
import { allDates, overlapsPeriod } from "../src/app/dashboard/production/task-period-filter";
import { initialWorkYear } from "../src/app/dashboard/production/work-entry";
import { taskRows } from "../src/app/dashboard/production/work-tasks";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构工作任务重读后同时按手选方案和任务内容筛选，重置可回到全部方案", () => {
  const first: Plan = {
    id: "plan-a",
    stationId: "sample",
    name: "虚构方案甲",
    category: "虚构检查",
    title: "虚构巡视",
    cycle: "每月",
    months: [2],
    items: [{ id: "item", type: "text", label: "虚构记录" }],
  };
  const second = {
    ...first,
    id: "plan-b",
    name: "虚构方案乙",
    workTasks: [{ ...first, id: "extra", title: "虚构清点" }],
  };
  const plans = [first, second];
  const filters = { ...emptyPlanFilters, planId: second.id, query: "巡视" };
  const selected = workPlanId(plans, first.id, filters);
  assert.deepEqual(
    taskRows(plans, selected, filters.query).map((row) => row.plan.id),
    [second.id],
  );
  assert.equal(workPlanId(plans, first.id, { ...emptyPlanFilters, planId: "" }), "");
});

const search: TaskSearch = {
  filters: {
    project: "虚构项目",
    q: "巡视",
    category: "虚构检查",
    year: "2033",
    month: "02",
    planId: "plan-b",
    status: "submitted",
  },
  number: "#301",
  period: { from: "2033-02-10", to: "2033-02-20" },
};
const tasks = [{ project: search.filters.project, workYear: search.filters.year }];

function defaults(mode: "create" | "review" | "history") {
  const entry = { create: "production-create", review: "production-review", history: "production-maintain" } as const;
  const year = initialWorkYear(entry[mode], mode, "2032-06");
  return {
    filters: { q: "", project: "", category: "", year, month: "", planId: "", status: "" },
    number: "",
    period: allDates,
  };
}

test("虚构新建清单只计更多筛选中的条件，重读后保留全部六项", () => {
  const initial = defaults("create");
  const read = (saved?: TaskSearch) => taskListQuery("create", true, tasks, initial, saved);
  assert.equal(read().extraCount, 0);
  assert.equal(read({ ...initial, period: { ...allDates, from: "2032-06-01" } }).extraCount, 1);
  assert.equal(read(search).extraCount, 6);
});

test("虚构新建与审核清单重建后沿用手选年度、工作计划、标题和查询范围", () => {
  for (const mode of ["create", "review"] as const) {
    const current = taskListQuery(mode, true, tasks, defaults(mode), search);
    assert.deepEqual(current.filters, search.filters);
    assert.equal(current.number, search.number);
    assert.deepEqual(current.period, search.period);
    assert.equal(current.remoteQuery, false);
  }
});

test("虚构维护清单重读时保留远端条件，按下达年度、开始月、编号与区间继续限定本地结果", () => {
  const current = taskListQuery("history", true, tasks, defaults("history"), search);
  assert.equal(current.remoteQuery, true);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(current.query)), {
    project: "虚构项目",
    q: "巡视",
    category: "虚构检查",
    planId: "plan-b",
    status: "submitted",
  });
  assert.equal(current.byWorkYear, true);
  assert.deepEqual([current.filters.year, current.filters.month, current.number], ["2033", "02", "#301"]);
  assert.deepEqual(current.period, search.period);
  assert.ok(overlapsPeriod({ startDate: "2033-02-16", endDate: "2033-02-18" }, current.period));
});

test("虚构生产任务重读后按原编号显示同名工作计划及已查年度、类别和项目部", () => {
  const { year, category, planId, project } = search.filters;
  const plan: Plan = {
    stationId: "sample",
    id: "plan-a",
    name: "虚构巡视方案",
    title: "虚构巡视",
    category: "虚构巡查",
    cycle: "每月",
    months: [2],
    items: [{ id: "item", type: "text", label: "虚构记录" }],
  };
  const task: ProductionTask = {
    ...plan,
    id: "sample-301",
    planId,
    planName: plan.name,
    category,
    project,
    workYear: year,
    startDate: "2032-02-10",
    endDate: "2032-02-20",
    status: "submitted",
    version: 2,
    result: "虚构巡视记录",
    itemResults: { item: "虚构记录" },
    history: [],
  };
  const month = "2032-06";
  const before = taskFilterOptions({ plans: [plan], tasks: [task] }, month, true);
  const retained = { ...search, planName: before.plans.get(planId) };
  const data = { plans: [plan], tasks: [] };
  const { years, categories, plans } = taskFilterOptions(data, month, false, retained);
  assert.equal(before.years[year], years[year]);
  assert.equal(years[year], "2033 年");
  assert.equal(categories[category], category);
  assert.deepEqual([...plans.keys()], [plan.id, planId]);
  const change = () => undefined;
  const html = renderToStaticMarkup(
    createElement(Filter, {
      label: "工作计划",
      value: planId,
      options: Object.fromEntries(plans),
      quoteNames: true,
      change,
    }),
  );
  assert.ok(html.includes(`>「${plan.name}」 · ${planId}</span>`));
  const projects = renderToStaticMarkup(
    createElement(ProjectFilter, { value: project, rows: data.tasks, retainValue: true, change }),
  );
  assert.ok(projects.includes(`title="${project}"`));
  assert.deepEqual([...taskFilterOptions(data, month, false, defaults("history")).plans.keys()], [plan.id]);
});
