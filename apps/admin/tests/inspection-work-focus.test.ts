import type { PlannedTask } from "../src/app/dashboard/plans/plan-dates";
import { resumeTaskEntry, resumeTaskFocus } from "../src/app/dashboard/tasks/_components/task-focus";
import { focusWorkEntry, orderByPlannedStart } from "../src/app/dashboard/tasks/_components/work-list";
import assert from "node:assert/strict";
import test from "node:test";

function sample(id: string, plannedDate?: string): PlannedTask {
  return {
    id,
    plannedDate,
    title: "虚构巡检任务",
    stationId: "sample",
    planId: "sample-plan",
    version: 1,
    status: "assigned",
    result: "",
    history: [{ action: "assign", role: "operator", at: "2026-10-01T09:00:00+08:00", note: "" }],
  };
}

test("虚构巡检清单在分页前按计划开始日升序，复用原工单且不改变输入顺序", () => {
  const rows = Array.from({ length: 11 }, (_, index) =>
    sample(`sample-${index}`, `2026-11-${String(11 - index).padStart(2, "0")}`),
  );
  const original = rows.slice();
  const ordered = orderByPlannedStart(rows);
  assert.deepEqual(rows, original);
  assert.deepEqual(ordered, [...original].reverse());
  assert.equal(ordered[0], original[10]);
  assert.equal(ordered[9], original[1]);
  assert.equal(ordered[10], original[0]);
});

test("虚构巡检同日保留来序，未填日期固定在原位，整月任务只按开始日排列", () => {
  const later = sample("later", "2026-12-03");
  const undated = sample("undated");
  const second = { ...sample("b", "2026-11-19"), occurrence: 2 };
  const first = { ...sample("a", "2026-11-19"), occurrence: 1 };
  const month = { ...sample("month", "2026-11-01"), plannedEndDate: "2026-11-30" };
  assert.deepEqual(orderByPlannedStart([later, undated, second, first, month]), [month, undated, second, first, later]);
});

test("同一虚构巡检单分别由行尾查看和任务名称打开，关闭只读详情回到各自入口", () => {
  const id = "sample-inspection";
  const focused: string[] = [];
  const body = {};
  function button(label: string) {
    return {
      dataset: { task: id },
      isConnected: true,
      ownerDocument: { body, activeElement: body },
      closest: () => null,
      focus(options: FocusOptions) {
        assert.equal(options.preventScroll, true);
        focused.push(label);
      },
    } as unknown as HTMLButtonElement;
  }
  const title = button("虚构巡检任务");
  const view = button("查看");
  const list = {
    closest: () => null,
    contains: (entry: HTMLButtonElement) => entry === title || entry === view,
    querySelector: () => title,
  } as unknown as HTMLElement;
  focusWorkEntry(list, id, view);
  focusWorkEntry(list, id, title);
  assert.deepEqual(focused, ["查看", "虚构巡检任务"]);
});

test("虚构巡检选图后保留主动改选的焦点，放弃本单修改后从外窗回到巡检结果", () => {
  const body = {};
  const dialog = {};
  const doc = { body, activeElement: body };
  function control() {
    return {
      isConnected: true,
      ownerDocument: doc,
      closest: (selector: string) => (selector === '[role="dialog"]' ? dialog : null),
      focus() {
        doc.activeElement = this;
      },
    } as unknown as HTMLElement;
  }
  const add = control();
  const result = control();
  resumeTaskFocus(add);
  assert.equal(doc.activeElement, add);
  result.focus();
  resumeTaskFocus(add);
  assert.equal(doc.activeElement, result);
  doc.activeElement = dialog;
  resumeTaskFocus(result);
  assert.equal(doc.activeElement, result);
});

test("虚构草稿入口消失后回到同单填报，筛选隐藏该行时回到列表标题", () => {
  const body = {};
  const doc = { body, activeElement: body };
  function entry(id: string) {
    return {
      dataset: { editTask: id },
      isConnected: true,
      ownerDocument: doc,
      closest: () => null,
      focus() {
        doc.activeElement = this;
      },
    };
  }
  const heading = entry("");
  const target = entry("demo-b");
  const rows = [entry("demo-a"), target];
  const list = { querySelectorAll: () => rows, querySelector: () => heading } as unknown as HTMLElement;
  resumeTaskEntry(list, "demo-b");
  assert.equal(doc.activeElement, target);
  rows.pop();
  doc.activeElement = body;
  resumeTaskEntry(list, "demo-b");
  assert.equal(doc.activeElement, heading);
});
