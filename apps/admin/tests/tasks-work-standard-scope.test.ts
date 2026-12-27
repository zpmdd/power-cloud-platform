import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { answerValues, checkItems } from "../src/app/dashboard/tasks/_components/answers";
import { StandardTable, TaskItems } from "../src/app/dashboard/tasks/_components/work-fields";
import type { InspectionItem } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const item: InspectionItem = {
  id: "sample-item",
  standardId: "sample-standard",
  standardVersion: 1,
  standardName: "虚构巡检标准",
  target: "虚构面板",
  name: "显示内容",
  standard: "记录示例文字",
  method: "目视",
  inputType: "text",
  options: [],
  example: "虚构示例",
};
const standard = {
  id: item.standardId,
  name: item.standardName,
  version: item.standardVersion,
  deviceType: "虚构仪表",
  inspectionType: "日常巡检",
  items: [item],
};

test("区域标准的范围列按登记顺序显示区域名，适用设备类型不影响分类", () => {
  const area = {
    ...standard,
    inspectionType: "区域",
    inspectionAreas: ["虚构甲区", "虚构乙区"],
    items: [{ ...item, inspectionObject: { kind: "area", name: "虚构甲区" } as const }],
  };
  const html = renderToStaticMarkup(createElement(StandardTable, { standards: [area] }));
  assert.match(html, /巡检类型<\/th><th>设备\/区域/);
  assert.match(html, /<td[^>]*>区域<\/td><td[^>]*>虚构甲区、虚构乙区<\/td>/);
});

test("按设备类型配置的标准保留原登记业务名称，适用类型单独列出", () => {
  const html = renderToStaticMarkup(createElement(StandardTable, { standards: [standard] }));
  assert.match(html, /<td[^>]*>设备<div[^>]*>原登记 · 日常巡检<\/div><\/td><td[^>]*>虚构仪表（设备类型）<\/td>/);
});

test("旧工单未记录标准范围时保留原巡视对象，分类和范围留空", () => {
  const inspection = checkItems([item], answerValues());
  const html = renderToStaticMarkup(createElement(TaskItems, { inspection, review: false }));
  assert.match(html, /<td[^>]*>—<\/td><td[^>]*>—<\/td>/);
  assert.match(html, /虚构面板/);
});
