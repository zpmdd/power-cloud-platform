import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { answerValues, checkItems } from "../src/app/dashboard/tasks/_components/answers";
import { InspectionItems } from "../src/app/dashboard/tasks/_components/inspection-items";
import { InspectionResults, StandardTable, TaskItems } from "../src/app/dashboard/tasks/_components/work-fields";
import type { InspectionItem } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const reading: InspectionItem = {
  id: "sample-a",
  standardId: "sample-panel",
  standardVersion: 2,
  standardName: "虚构面板核对",
  inspectionType: "区域",
  inspectionAreas: ["虚构甲区", "虚构乙区"],
  target: "虚构仪表",
  name: "甲相",
  project: "",
  standard: "甲相读数（伏）",
  method: "目视",
  inputType: "number",
  options: [],
  example: "12",
};
const color: InspectionItem = {
  ...reading,
  id: "sample-color",
  name: "主色",
  standard: "记录图例主色",
  inputType: "choice",
  options: ["红", "蓝"],
  displayType: "dropdown",
  photoMark: true,
  example: "蓝",
};
const marks: InspectionItem = {
  ...color,
  id: "sample-marks",
  name: "全部颜色",
  standard: "记录全部标记颜色",
  inputType: "multiChoice",
  displayType: "check",
  example: "红、蓝",
};

test("方案预览和工单详情都按当前标准省去空项目列，填报样式与示例分列只读", () => {
  const items = [color, marks, reading];
  const standard = {
    id: reading.standardId,
    name: reading.standardName,
    version: reading.standardVersion,
    inspectionType: reading.inspectionType,
    inspectionAreas: reading.inspectionAreas,
    items,
  };
  const inspection = checkItems(items, answerValues());
  for (const view of [
    createElement(StandardTable, { standards: [standard] }),
    createElement(TaskItems, { inspection, review: false }),
  ]) {
    const html = renderToStaticMarkup(view);
    assert.match(html, /巡视对象<\/th><th>巡视标准.*巡视方法.*填报类型.*填写示例/);
    assert.match(html, /下拉.*相机标识.*<td>蓝<\/td>.*勾选.*相机标识.*<td>红、蓝<\/td>.*数值.*<td>12<\/td>/);
    assert.equal(html.match(/相机标识/g)?.length, 2);
    assert.match(html, /巡检类型.*设备\/区域.*虚构甲区、虚构乙区/);
    assert.doesNotMatch(html, /<select|<input|填报结果/);
  }
  const mixed = checkItems([{ ...reading, project: undefined }, color], answerValues());
  const detail = renderToStaticMarkup(createElement(TaskItems, { inspection: mixed, review: false }));
  assert.match(detail, /巡视项目<\/th>.*>甲相<.*甲相读数.*>—<.*记录图例主色.*目视.*下拉/);
});

test("按派单样式填报下拉、勾选和旧版单选，保留选项与原答案格式", () => {
  const legacy = {
    ...color,
    id: "sample-legacy",
    name: "底色",
    project: undefined,
    displayType: undefined,
    photoMark: false,
  };
  const answers = [
    { itemId: color.id, value: "红" },
    { itemId: marks.id, value: ["蓝", "红"] },
    { itemId: legacy.id, value: "蓝" },
  ];
  const inspection = checkItems([{ ...color, project: "图例" }, marks, legacy], answerValues(answers));
  const html = renderToStaticMarkup(
    createElement(InspectionItems, { inspection, change: () => assert.fail(), disabled: false }),
  );
  assert.match(html, /虚构仪表 · 图例 · 主色.*下拉.*相机标识.*<select.*selected="">红<\/option>/);
  assert.match(html, /勾选.*type="checkbox".*单选.*type="radio"/);
  assert.deepEqual(inspection.answers, answers);
});

test("复核同名标准按派单编号逐项显示分相数值，切换至不分层对象时保留三列", () => {
  const first = { ...reading, project: "分相电压" };
  const second = { ...first, id: "sample-b", name: "乙相", standard: "乙相读数（伏）" };
  const other = { ...reading, id: "sample-other", standardId: "sample-other-panel" };
  const { groups } = checkItems(
    [first, color, second, other],
    answerValues([
      { itemId: other.id, value: "34" },
      { itemId: second.id, value: "23" },
      { itemId: first.id, value: "21" },
      { itemId: color.id, value: "蓝" },
    ]),
  );
  const render = (index: number) =>
    renderToStaticMarkup(createElement(InspectionResults, { group: groups[index], target: reading.target }));
  const grouped = render(0);
  assert.match(grouped, /巡视对象.*巡视项目.*巡视标准.*填报结果/);
  assert.match(
    grouped,
    /rowSpan="3".*虚构仪表.*rowSpan="2".*分相电压.*甲相读数（伏）.*>21<.*乙相读数（伏）.*>23<.*记录图例主色.*>蓝</i,
  );
  const flat = render(1);
  assert.match(flat, /巡视对象<\/th><th>巡视标准<\/th><th>填报结果<\/th>.*甲相读数（伏）.*>34</);
  assert.doesNotMatch(flat, /填报类型|填写示例|巡视方法|分相电压/);
});
