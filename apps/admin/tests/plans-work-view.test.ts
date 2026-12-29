import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DirectoryStationField, PlanIdentityCells, PlanViewButton } from "../src/app/dashboard/plans/plan-list";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构单站巡检目录未指定电站时，选项、行内站名和提示保留同一来源", () => {
  const site = { id: "sample-site", name: "虚构巡检电站", capacityMW: 1 };
  const select = renderToStaticMarkup(
    createElement(DirectoryStationField, { sites: [site], value: "", change: () => undefined }),
  );
  assert.match(select, /aria-label="电站名称"/);
  assert.match(select, /<option value="" selected="">请选择<\/option>/);
  assert.match(select, /<option value="sample-site">虚构巡检电站<\/option>/);
  const plan = {
    stationId: site.id,
    stationName: site.name,
    id: "sample-plan",
    name: "虚构巡检方案",
    workPlan: "虚构工作计划",
    cycle: "每日",
    enabled: true,
    version: 1,
    bindings: [{ id: "sample-standard", version: 1 }],
    taskCount: 0,
    executedCount: 0,
  };
  const cells = renderToStaticMarkup(createElement(PlanIdentityCells, { plan }));
  assert.match(cells, /虚构工作计划<\/td><td[^>]*title="虚构巡检电站">虚构巡检电站<\/td><td[^>]*>虚构巡检方案/);
  assert.match(cells, /sample-plan/);
});

test("虚构巡检方案使用一个带浮签的查看文字按钮", () => {
  const plan = { name: "虚构巡检方案", id: "sample-plan" };
  const html = renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(PlanViewButton, { plan, onClick: () => undefined })),
  );
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 1);
  assert.match(buttons[0], /data-slot="tooltip-trigger"/);
  assert.match(buttons[0], /aria-label="查看 虚构巡检方案 · sample-plan"/);
  assert.doesNotMatch(buttons[0], /\stitle=/);
  assert.match(html, />查看<\/button>/);
  assert.doesNotMatch(html, /<svg/);
});
