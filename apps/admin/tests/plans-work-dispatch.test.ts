import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { dispatchLabel } from "../src/app/dashboard/plans/dispatch-counts";
import { DispatchValue } from "../src/app/dashboard/plans/dispatch-value";
import { ReceiptStatus, restoreImportFocus } from "../src/app/dashboard/plans/import-tasks";
import { legacyCounts, type PlanRow } from "../src/app/dashboard/plans/plan-data";
import type { PlannedTask } from "../src/app/dashboard/plans/plan-dates";
import { receiptState } from "../src/app/dashboard/plans/receipt-status";
import { Issued } from "../src/app/dashboard/standards/changes";
import type { PlanImpact } from "../src/app/dashboard/standards/shared";
import assert from "node:assert/strict";
import test from "node:test";

const plan = {
  stationId: "demo",
  id: "demo-plan",
  name: "虚构月度方案",
  workPlan: "虚构月度计划",
  cycle: "每月",
  version: 2,
  enabled: true,
  bindings: [],
  standards: [],
};

test("虚构方案在清单显示派发数，详情区分未分列、有效清单和已核撤派", () => {
  const render = (row: PlanRow, detailed = false) =>
    renderToStaticMarkup(createElement(DispatchValue, { plan: row, detailed })).replace(/<[^>]+>/g, "");
  const empty = { ...plan, taskCount: 0, executedCount: 0 };
  assert.equal(render(empty), "0");
  assert.equal(render(empty, true), "0 单");
  assert.equal(render({ ...empty, taskCount: 5 }, true), "5 单 · 明细未分列");
  const split = { ...empty, taskCount: 5, issuedCount: 5, effectiveCount: 4, withdrawnCount: 1 };
  assert.equal(render(split), "5");
  assert.equal(render(split, true), "5 单 · 仍有效 4 单 · 已核撤派 1 单 · 待核 0 单");
  assert.match(render({ ...empty, taskCount: 5, unverifiedCount: 2 }), /待核.*历史留存 5 单 · 待核 2 单/);
  assert.match(render({ ...plan, legacy: true, ...legacyCounts([]) }), /未提供.*有效清单 0 单/);
});

test("虚构方案按全期分列，历史版本使用自己的已派数，旧版与待核分开", () => {
  const impact: PlanImpact = {
    plan,
    previous: null,
    updates: [],
    referenceCounts: [],
    taskCount: 5,
    versionTaskCount: 3,
    unversionedTaskCount: 1,
    issuedCount: 5,
    effectiveCount: 4,
    withdrawnCount: 1,
  };
  const render = (row: PlanImpact) =>
    renderToStaticMarkup(createElement(Issued, { impact: row })).replace(/<[^>]+>/g, "");
  assert.match(
    render(impact),
    /累计已派 5 单 · V2 已派 3 单 · 未记录方案版本 1 单.*仍有效 4 单 · 已核撤派 1 单 · 待核 0 单/,
  );
  assert.match(
    render({ ...impact, issuedCount: null, effectiveCount: null, withdrawnCount: null, unverifiedCount: 2 }),
    /历史留存 5 单.*待核 2 单/,
  );
  assert.match(dispatchLabel({ taskCount: 5 }), /累计派发 5 单 · 有效、撤派及待核未分列/);
});

const first: PlannedTask = {
  stationId: plan.stationId,
  id: "demo-task",
  title: plan.name,
  planId: plan.id,
  planVersion: plan.version,
  workPlan: plan.workPlan,
  cycle: plan.cycle,
  plannedDate: "2027-12-31",
  inspectionItems: [
    {
      id: "demo-item",
      standardId: "demo-standard",
      standardName: "虚构巡视标准",
      standardVersion: 1,
      target: "虚构区域",
      name: "虚构检查项",
      standard: "记录外观",
      method: "目视",
      inputType: "text",
      options: [],
      example: "虚构示例",
    },
  ],
  version: 1,
  status: "assigned",
  result: "",
  history: [{ action: "assign", role: "operator", at: "2027-12-01T10:00:00+08:00", note: plan.name }],
};

test("虚构旧目录只汇总有效清单，有过提交即计一次，归档包含在有效清单内", () => {
  const submitted = { action: "submit", role: "operator", at: "2027-12-31T10:00:00+08:00", note: "虚构记录" } as const;
  const counts = legacyCounts([
    first,
    { status: "submitted", history: [...first.history, submitted] },
    {
      status: "archived",
      history: [
        ...first.history,
        submitted,
        { action: "return", role: "reviewer", at: "2027-12-31T10:30:00+08:00", note: "虚构补充" },
        { ...submitted, at: "2027-12-31T11:00:00+08:00" },
        { action: "archive", role: "reviewer", at: "2027-12-31T12:00:00+08:00", note: "虚构归档" },
      ],
    },
  ]);
  assert.deepEqual(counts, { effectiveCount: 3, archivedCount: 1, executedCount: 2 });
  assert.match(dispatchLabel({ legacy: true, ...counts }), /有效清单 3 单 · 累计派发、撤派及待核未提供/);
});

test("虚构原号的首派计划和后续版本分别展示，撤派按已核原件只读回看", () => {
  const before = { plannedDate: "2027-12-31", plannedEndDate: "2027-12-31" };
  const after = { plannedDate: "2027-12-30", plannedEndDate: "2028-01-02" };
  const second: PlannedTask = {
    ...first,
    ...after,
    version: 2,
    history: [
      ...first.history,
      { action: "reschedule", role: "operator", note: "虚构日期调整", at: "2027-12-02T10:00:00+08:00", before, after },
    ],
  };
  const active = receiptState(first, [second]);
  assert.match(
    renderToStaticMarkup(createElement(ReceiptStatus, { state: active })),
    /仍有效 · 任务 V2.*当前计划 2027-12-30 至 2028-01-02/,
  );
  const retained = receiptState(first, [], {
    original: first,
    candidate: false,
    task: {
      ...second,
      version: 3,
      withdrawn: true,
      readOnly: true,
      originalSchedule: before,
      history: [
        ...second.history,
        { action: "withdraw", role: "operator", note: "虚构留存原因", at: "2027-12-03T10:00:00+08:00", before: after },
      ],
    },
  });
  assert.match(
    renderToStaticMarkup(createElement(ReceiptStatus, { state: retained })),
    /已核撤派 · 只读 · 任务 V3.*虚构留存原因/,
  );
  assert.equal(first.plannedDate, "2027-12-31");
});

test("巡检导入重选留在文件窗口，退出用本次入口重建后的按钮，不打断已转移的焦点", () => {
  const body = {};
  const doc = { body, activeElement: body };
  const focused: string[] = [];
  function button(label: string, open: boolean) {
    return {
      isConnected: true,
      ownerDocument: doc,
      closest: () => null,
      getAttribute: (name: string) => (name === "aria-expanded" ? String(open) : null),
      focus(options: FocusOptions) {
        assert.equal(options.preventScroll, true);
        focused.push(label);
        doc.activeElement = this;
      },
    } as unknown as HTMLButtonElement;
  }

  const trigger = { current: button("虚构巡检方案", true) };
  function close() {
    const event = new Event("closeAutoFocus", { cancelable: true });
    restoreImportFocus(trigger, event);
    assert.equal(event.defaultPrevented, true);
  }
  close();
  assert.deepEqual(focused, []);
  trigger.current = button("虚构巡检方案 · 导入巡检任务", false);
  close();
  assert.equal(doc.activeElement, trigger.current);
  doc.activeElement = { label: "其他操作" };
  close();
  assert.deepEqual(focused, ["虚构巡检方案 · 导入巡检任务"]);
});
