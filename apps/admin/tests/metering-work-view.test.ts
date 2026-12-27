import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DailyStationCell } from "../src/app/dashboard/daily/daily-work";
import { PlanEditButton } from "../src/app/dashboard/metering/plan-list";
import { MeteringViewButton } from "../src/app/dashboard/metering/view-button";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("日报行用当前虚构电站名称作为浮签入口", () => {
  const name = "虚构示例站 · sample";
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(DailyStationCell, { name })));
  assert.match(html, /<td[^>]*data-slot="tooltip-trigger"[^>]*>虚构示例站 · sample<\/td>/);
  assert.doesNotMatch(html, /<button|\stitle=/);
});

test("虚构日报和计划行各保留一个带独立名称的查看按钮", () => {
  const labels = ["2032-04-01 生产日报", "虚构示例站 2032 年 计划上网电量"];
  const buttons = labels.map((label) =>
    createElement(MeteringViewButton, { key: label, label, viewing: false, onClick: () => undefined }),
  );
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, buttons));
  const triggers = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(triggers.length, labels.length);
  for (const [index, trigger] of triggers.entries()) {
    assert.match(trigger, /data-slot="tooltip-trigger"/);
    assert.ok(trigger.includes(`aria-label="查看 ${labels[index]}"`));
    assert.doesNotMatch(trigger, /\stitle=/);
  }
  assert.equal(html.match(/lucide-eye/g)?.length, labels.length);
});

test("虚构发电计划次行修改浮签独立于首行查看的提示范围", () => {
  const first = "虚构示例站 2032 年 计划发电量";
  const second = "虚构示例站 2032 年 计划上网电量";
  const onClick = () => undefined;
  const view = createElement(MeteringViewButton, { label: first, viewing: false, onClick });
  const eye = renderToStaticMarkup(createElement(TooltipProvider, null, view));
  const pencil = renderToStaticMarkup(createElement(PlanEditButton, { label: second, onClick }));
  assert.ok(eye.includes(`aria-label="查看 ${first}"`));
  assert.ok(pencil.includes(`aria-label="修改 ${second}"`));
  assert.match(eye, /lucide-eye/);
  assert.match(pencil, /lucide-pencil-line/);
  for (const button of [eye, pencil]) {
    assert.equal(button.match(/<button\b/g)?.length, 1);
    assert.match(button, /data-slot="tooltip-trigger"/);
    assert.doesNotMatch(button, /\stitle=/);
  }
});
