import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { Filter } from "../src/app/dashboard/production/filters";
import { TaskTitle } from "../src/app/dashboard/production/task-list";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构工作计划和任务类别选中同名值后，各自的字段名仍在选择框外", () => {
  const name = "虚构巡查";
  for (const [label, value] of [
    ["工作计划", "sample-plan"],
    ["任务类别", name],
  ]) {
    const html = renderToStaticMarkup(
      createElement(Filter, {
        label,
        showLabel: true,
        quoteNames: true,
        options: { [value]: name },
        value,
        change: () => undefined,
      }),
    );
    assert.ok(html.includes(`>${label}</span><button`));
    assert.ok(html.includes(`aria-label="${label}"`));
    assert.ok(html.includes(`title="「${name}」"`));
    assert.ok(html.includes(`>「${name}」</span>`));
  }
});

function titleText(title: string, workYear?: string) {
  return renderToStaticMarkup(createElement(TaskTitle, { title, workYear })).replace(/<[^>]+>/g, "");
}

test("虚构执行任务仅追加已记录的下达年度，原题带同年或未记年度时保留原题", () => {
  const title = "虚构设备巡查";
  const dated = `${title}【2032年】`;
  assert.equal(titleText(title, "2032"), dated);
  for (const marked of [dated, `2032 年${title}`, `2032年度${title}`]) {
    assert.equal(titleText(marked, "2032"), marked);
  }
  assert.equal(titleText(title), title);
});

test("虚构设备编号与下达年度相同时，工作任务保留编号并显示年度", () => {
  const title = "虚构 2032 号设备巡查";
  assert.equal(titleText(title, "2032"), `${title}【2032年】`);
});
