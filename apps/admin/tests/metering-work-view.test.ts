import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DailyStationCell } from "../src/app/dashboard/daily/daily-work";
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
