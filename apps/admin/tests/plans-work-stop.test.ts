import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { matchesRemoval, RemovalTrigger, removable, selectedRemoval } from "../src/app/dashboard/plans/plan-removal";
import { PlanStatusTrigger } from "../src/app/dashboard/plans/plan-switch";
import assert from "node:assert/strict";
import test from "node:test";

const plan = {
  stationId: "sample-site",
  id: "sample-a",
  name: "虚构巡检方案",
  workPlan: "虚构工作计划",
  version: 2,
  cycle: "每月",
  bindings: [{ id: "sample-standard", version: 1 }],
  enabled: true,
};

test("虚构方案表级入口初始可见，本页单选后标明原号和旧任务去向", () => {
  const current = { ...plan, taskCount: 3, executedCount: 2 };
  const page = [current, { ...current, id: "sample-b", enabled: false }];
  const empty = renderToStaticMarkup(createElement(RemovalTrigger, { onClick: () => undefined }));
  assert.match(empty, /disabled="".*移出目录/);
  const selected = selectedRemoval([current], page);
  assert.equal(selected, current);
  assert.ok(removable(current, current.stationId));
  const html = renderToStaticMarkup(createElement(RemovalTrigger, { plan: selected, onClick: () => undefined }));
  assert.match(html, /type="button"/);
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(html, /aria-label="移出目录 · 所选 · 虚构巡检方案 · sample-a"/);
  assert.match(html, /已生成任务不受影响/);
  assert.match(html, /lucide-list-minus.*移出目录<\/button>/);
});

test("同名虚构方案的行内状态开关显示本行编号及启用状态", () => {
  const row = { ...plan, id: "sample-b" };
  const html = renderToStaticMarkup(
    createElement(PlanStatusTrigger, { plan: row, disabled: false, onOpen: () => undefined }),
  );
  assert.equal(html.match(/<button\b/g)?.length, 1);
  assert.match(html, /role="switch"/);
  assert.match(html, /aria-checked="true"/);
  assert.match(html, /aria-label="方案派单状态 虚构巡检方案 · sample-b"/);
  assert.match(html, /已生成任务不受影响/);
});

test("虚构停用方案行末独立指向本行，留存回执保留原状态、计划数与有序绑定", () => {
  const row = {
    ...plan,
    id: "sample-b",
    enabled: false,
    plannedExecutionCount: 0,
    description: "虚构月度巡检",
    bindings: [...plan.bindings, { id: "sample-extra", version: 3 }],
  };
  assert.ok(removable(row, row.stationId));
  const html = renderToStaticMarkup(createElement(RemovalTrigger, { plan: row, row: true, onClick: () => undefined }));
  assert.match(html, /aria-label="更多操作 · 移出目录 · 本行 · 虚构巡检方案 · sample-b"/);
  assert.match(html, /aria-haspopup="menu"[^>]*>更多<\/button>/);
  const reason = "虚构月度安排已结束";
  assert.ok(
    matchesRemoval(
      row,
      {
        ...row,
        version: 3,
        removed: true,
        confirmed: true,
        canAssign: false,
        role: "operator",
        at: "2027-04-05T09:30:00+08:00",
        reason,
      },
      reason,
    ),
  );
});
