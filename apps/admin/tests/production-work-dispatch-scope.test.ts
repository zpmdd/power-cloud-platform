import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { DispatchSite, Project } from "../src/app/dashboard/production/cross-dispatch";
import { CrossSites, ProjectFields, stationSelection } from "../src/app/dashboard/production/cross-sites";
import assert from "node:assert/strict";
import test from "node:test";

function site(stationId: string, hasPlan = true): DispatchSite {
  return {
    stationId,
    name: `虚构站${stationId}`,
    projectId: "sample-project",
    project: "虚构项目部",
    plans: hasPlan
      ? [
          {
            stationId,
            id: `plan-${stationId}`,
            version: 2,
            name: "虚构月度计划",
            title: "虚构巡视记录",
            description: "",
            category: "虚构维护",
            cycle: "月",
            months: [6],
            items: [{ id: "sample-item", label: "虚构记录", type: "text" }],
          },
        ]
      : [],
  };
}

const project: Project = {
  id: "sample-project",
  name: "虚构项目部",
  sites: [site("A"), site("B"), site("C", false)],
};
const dates = { planId: "plan-A", startDate: "2031-06-03", endDate: "2031-06-04" };
const month = "2031-06";
const noop = () => undefined;

test("本站首行显示必填项目部，展开电站任务前全选不可用，两框初始均未勾选", () => {
  const html = renderToStaticMarkup(
    createElement(ProjectFields, {
      projects: [project],
      select: noop,
      stationLabel: "虚构项目部 · 虚构站A（本站）",
      disabled: false,
      toggle: noop,
    }),
  );
  assert.match(html, /项目部（必填）.*虚构站A（本站）.*全选.*电站任务/);
  const boxes = html.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? [];
  assert.equal(boxes.length, 2);
  assert.match(boxes[0], /disabled/);
  assert.doesNotMatch(boxes[1], /disabled/);
  assert.doesNotMatch(boxes.join(""), /checked/);
});

test("全选仅补入有方案的电站，保留原选方案和日期，新勾选站仍需选方案", () => {
  const choices = new Map([["A", dates]]);
  const { toggleAll } = stationSelection(project, choices, month);
  assert.ok(toggleAll);
  const selected = toggleAll(true);
  assert.deepEqual([...selected.keys()], ["A", "B"]);
  assert.deepEqual(selected.get("A"), dates);
  assert.deepEqual(selected.get("B"), { planId: "", startDate: "2031-06-01", endDate: "2031-06-30" });
  assert.ok(stationSelection(project, selected, month).checked);
  assert.equal(choices.size, 1);
});

test("展开后按站显示已选范围、方案版本和两个按日填写的必填时间", () => {
  const html = renderToStaticMarkup(
    createElement(CrossSites, {
      project,
      projects: [project],
      month,
      choices: new Map([["A", dates]]),
      change: noop,
      select: noop,
      collapse: noop,
      disabled: false,
    }),
  );
  assert.match(html, /已选 1 \/ 2 个可下达站.*虚构站A.*虚构月度计划 · V2/);
  assert.match(html, /计划开始时间（必填）.*2031-06-03.*计划结束时间（必填）.*2031-06-04/);
  assert.equal(html.match(/type="date"[^>]*required/g)?.length, 2);
  assert.match(html, /min="2031-06-03" max="9999-12-31"/);
});
