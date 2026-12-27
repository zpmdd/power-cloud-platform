import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Standard } from "../src/app/dashboard/standards/shared";
import { ProjectTable } from "../src/app/dashboard/standards/standard-tables";
import { answerValues, checkItems } from "../src/app/dashboard/tasks/_components/answers";
import { InspectionItems } from "../src/app/dashboard/tasks/_components/inspection-items";
import { InspectionResults, StandardTable, TaskItems } from "../src/app/dashboard/tasks/_components/work-fields";
import type { InspectionItem } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const color: InspectionItem = {
  id: "color",
  standardId: "sample",
  standardVersion: 1,
  standardName: "虚构图例核对",
  inspectionType: "区域",
  inspectionAreas: ["虚构区域"],
  target: "虚构图例",
  name: "主色",
  standard: "记录主色",
  method: "目视",
  inputType: "choice",
  displayType: "dropdown",
  photoMark: true,
  options: ["橙", "蓝"],
  example: "蓝",
};

test("标准、方案和任务查看按行显示下拉可选值，仅旁注实际配置的单项示例", () => {
  const items = [
    color,
    {
      ...color,
      id: "mark",
      name: "标记",
      standard: "是否有标记",
      options: ["是", "否"],
      photoMark: false,
      example: "",
    },
  ];
  const standard: Standard = {
    stationId: "fictional",
    id: color.standardId,
    version: color.standardVersion,
    name: color.standardName,
    inspectionType: "区域",
    inspectionAreas: color.inspectionAreas,
    deviceType: "",
    sortOrder: 1,
    role: "seed",
    reason: "虚构演示",
    at: "2026-01-01T00:00:00+08:00",
    items,
  };
  const inspection = checkItems(items, answerValues());
  for (const view of [
    createElement(ProjectTable, { standard }),
    createElement(StandardTable, { standards: [standard] }),
    createElement(TaskItems, { inspection, review: false }),
  ]) {
    const html = renderToStaticMarkup(view);
    assert.match(html, /下拉.*相机标识.*<\/td><td>.*可选值（单选）.*橙\/蓝.*单项示例 · 蓝.*下拉.*是\/否/);
    assert.equal(html.match(/单项示例/g)?.length, 1);
    assert.doesNotMatch(html, /橙、蓝|是、否|<select|<input|填报结果/);
  }
});

test("三项下拉、普通单选和勾选沿用原来的选项和示例", () => {
  const items: InspectionItem[] = [
    { ...color, options: ["橙", "蓝", "绿"] },
    { ...color, id: "base", name: "底色", displayType: undefined },
    { ...color, id: "all", name: "所有颜色", inputType: "multiChoice", displayType: "check", example: "橙、蓝" },
  ];
  const inspection = checkItems(items, answerValues());
  const html = renderToStaticMarkup(createElement(TaskItems, { inspection, review: false }));
  assert.match(html, /下拉.*橙、蓝、绿.*<td>蓝<\/td>.*单选.*橙、蓝.*<td>蓝<\/td>.*勾选.*<td>橙、蓝<\/td>/);
  assert.doesNotMatch(html, /可选值|单项示例|橙\/蓝/);
});

test("填报与复核只呈现实际选择，不把成对提示作为答案", () => {
  const inspection = checkItems([color], answerValues([{ itemId: color.id, value: "橙" }]));
  const editor = renderToStaticMarkup(
    createElement(InspectionItems, { inspection, disabled: false, change: assert.fail }),
  );
  assert.match(editor, /<select.*selected="">橙<\/option>.*>蓝<\/option>/);
  const results = renderToStaticMarkup(
    createElement(InspectionResults, { group: inspection.groups[0], target: color.target }),
  );
  assert.match(results, /填报结果.*>橙</);
  assert.doesNotMatch(results, /蓝|填写示例/);
  assert.doesNotMatch(editor + results, /橙\/蓝|单项示例/);
});
