import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { Timeline } from "../src/app/dashboard/defects/defect-detail";
import type { Detail } from "../src/app/dashboard/defects/defects";
import assert from "node:assert/strict";
import test from "node:test";

const report: Detail["history"][number] = {
  action: "report",
  version: 1,
  role: "operator",
  status: "reported",
  at: "2026-10-30T22:20:00",
  note: "虚构报缺",
};

function timeline(history: Detail["history"], newestFirst = false) {
  return renderToStaticMarkup(createElement(Timeline, { defectId: "DEMO-01", history, newestFirst }));
}

test("早年记录固定按东八区显示，不受历史夏令时影响", () => {
  const html = timeline([{ ...report, at: "1990-06-30T15:30:00Z" }]);
  assert.match(html, /1990-06-30 23:30:00/);
});

test("缺时区、无效日期和空值不补时间，也不标记为可解析的时间元素", () => {
  const html = timeline([
    report,
    { ...report, action: "start", version: 2, at: "2026-02-30T22:20:00Z", note: "虚构开始" },
    { ...report, action: "progress", version: 3, at: "", note: "虚构进展" },
  ]);
  assert.equal(html.match(/时刻或时区不明/g)?.length, 2);
  assert.match(html, /未记录.*虚构进展/);
  assert.doesNotMatch(html, /<time\b|datetime=|2026-|Invalid Date/i);
});

test("原单和倒序历次记录分别核对提交时间与恢复时刻，不互相补值", () => {
  const submit: Detail["history"][number] = {
    ...report,
    action: "submit",
    version: 2,
    status: "submitted",
    at: "2026-10-30T23:30:00",
    recoveredAt: "2026-10-30T23:10:00+08:00",
    note: "虚构提交",
  };
  for (const newestFirst of [false, true]) {
    const html = timeline([report, submit], newestFirst);
    assert.equal(html.indexOf("虚构提交") < html.indexOf("虚构报缺"), newestFirst);
    assert.equal(html.match(/时刻或时区不明/g)?.length, 2);
    assert.match(html, /本次恢复时刻 2026-10-30 23:10:00/);
    assert.doesNotMatch(html, /<time\b|23:30:00|07:30:00/);
  }
  const html = timeline([{ ...submit, at: "2026-10-30T15:30:00Z", recoveredAt: "2026-10-30T23:10:00" }]);
  assert.match(html, /本次恢复时刻 时刻或时区不明/);
  assert.match(html, />2026-10-30 23:30:00<\/time>/);
});

test("带明确偏移的事件保留原始时间属性，跨日按东八区显示", () => {
  for (const at of ["2026-10-30T22:20:00Z", "2026-10-31T06:20:00+08:00", "2026-10-30T17:20:00-05:00"]) {
    const html = timeline([{ ...report, at }]);
    assert.ok(html.includes(`dateTime="${at}"`));
    assert.match(html, /<time\b[^>]*>2026-10-31 06:20:00<\/time>/);
  }
});
