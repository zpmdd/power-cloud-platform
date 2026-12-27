import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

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

test("虚构单选方案的停止新派按钮标明目标、确认入口和旧任务去向", () => {
  const html = renderToStaticMarkup(
    createElement(PlanStatusTrigger, { plan, stopOnly: true, disabled: false, onOpen: () => undefined }),
  );
  assert.match(html, /type="button"/);
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(html, /aria-label="停止新派 虚构巡检方案 · sample-a"/);
  assert.match(html, /已生成任务不受影响/);
  assert.match(html, />停止新派<\/button>/);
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
