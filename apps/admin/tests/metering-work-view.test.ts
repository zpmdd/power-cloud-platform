import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DailyStationCell } from "../src/app/dashboard/daily/daily-work";
import { PlanStationField } from "../src/app/dashboard/metering/plan-editor";
import { PlanEditButton } from "../src/app/dashboard/metering/plan-list";
import { MeteringViewButton, RowMore } from "../src/app/dashboard/metering/view-button";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { stationOptions } from "../src/lib/station-options";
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
  assert.equal(html.match(/>查看<\/button>/g)?.length, labels.length);
  assert.doesNotMatch(html, /<svg/);
});

test("虚构发电计划次行修改浮签独立于首行查看的提示范围", () => {
  const first = "虚构示例站 2032 年 计划发电量";
  const second = "虚构示例站 2032 年 计划上网电量";
  const onClick = () => undefined;
  const view = createElement(MeteringViewButton, { label: first, viewing: false, onClick });
  const eye = renderToStaticMarkup(view);
  const pencil = renderToStaticMarkup(createElement(PlanEditButton, { label: second, onClick }));
  assert.ok(eye.includes(`aria-label="查看 ${first}"`));
  assert.ok(pencil.includes(`aria-label="修改 ${second}"`));
  assert.match(eye, />查看<\/button>/);
  assert.match(pencil, />修改<\/button>/);
  for (const button of [eye, pencil]) {
    assert.equal(button.match(/<button\b/g)?.length, 1);
    assert.match(button, /data-slot="tooltip-trigger"/);
    assert.doesNotMatch(button, /\stitle=/);
  }
});

test("月计划固定站点显示同名虚构电站的完整标签，新增时保留选择框", () => {
  const name = "虚构示例  联合发电与综合能源示范基地东区光伏电站";
  const sites = ["sample-a", "sample-b"].map((id) => ({ name, id, capacityMW: 1 }));
  const { label } = stationOptions(sites);
  const options = Object.fromEntries(sites.map((site) => [site.id, label(site)]));
  const props = { value: sites[1].id, options, change: () => undefined };
  const fixed = renderToStaticMarkup(createElement(PlanStationField, { ...props, fixed: true }));
  assert.match(fixed, /for="plan-station"[^>]*>电站名称<\/label>/);
  assert.match(fixed, /<output[^>]*id="plan-station"[^>]*wrap-anywhere/);
  assert.ok(fixed.includes(`>${name} · sample-b</output>`));
  assert.doesNotMatch(fixed, /<button|\stitle=|sample-a/);

  const add = renderToStaticMarkup(createElement(PlanStationField, { ...props, fixed: false }));
  assert.match(add, /role="combobox"/);
  assert.match(add, /aria-label="计划电站"/);
  assert.doesNotMatch(add, /<output|\sdisabled=/);
});

test("虚构计划和考核的附加操作提供带行名的菜单入口", () => {
  for (const action of ["撤回误录", "按笔核对误录"]) {
    const label = "虚构示例站 2032 年";
    const html = renderToStaticMarkup(createElement(RowMore, { label, action, open: () => undefined }));
    assert.ok(html.includes(`aria-label="更多操作 · ${label}"`));
    assert.match(html, /aria-haspopup="menu"/);
    assert.match(html, />更多<\/button>/);
    assert.doesNotMatch(html, /<svg/);
  }
});
