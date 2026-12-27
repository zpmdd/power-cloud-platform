import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { CheckItem, Standard } from "../src/app/dashboard/standards/shared";
import { ProjectTable, StandardTree } from "../src/app/dashboard/standards/standard-tables";
import { answerValues, checkItems } from "../src/app/dashboard/tasks/_components/answers";
import { InspectionResults, StandardTable, TaskItems } from "../src/app/dashboard/tasks/_components/work-fields";
import assert from "node:assert/strict";
import test from "node:test";

const record: Standard = {
  stationId: "fictional",
  id: "demo",
  name: "虚构示意图核对",
  version: 1,
  role: "seed",
  reason: "虚构演示",
  at: "2026-01-01T10:00:00+08:00",
  inspectionType: "区域",
  deviceType: "虚构面板",
  groupName: "虚构资料",
  sortOrder: 10,
  items: [],
};

test("巡检标准初始展示分组与空项目表，筛选后展开并显示排序、类型和对应维护入口", () => {
  const rows = [{ ...record, itemCount: 2 }];
  const tree = (filtered: boolean) =>
    renderToStaticMarkup(
      createElement(StandardTree, { rows, selected: "", filtered, select: assert.fail, edit: () => assert.fail() }),
    );
  const initial = tree(false);
  assert.match(initial, /aria-expanded="false"/);
  assert.match(initial, /虚构资料/);
  assert.match(tree(true), /aria-expanded="true".*10\. 虚构示意图核对.*区域.*维护标准 虚构示意图核对/);
  const empty = renderToStaticMarkup(createElement(ProjectTable, {}));
  assert.match(empty, /巡视对象.*巡视项目.*巡视标准.*巡视方法.*填报类型.*填写示例.*操作.*暂无数据/);
});

test("巡检项目按实际层级切换表头，同一对象与项目跨行，示例、选项和相机标识按项呈现", () => {
  const sample: CheckItem = {
    target: "虚构卡片",
    name: "标记数量",
    project: "",
    standard: "统计标记（个）",
    method: "目视",
    inputType: "number",
    options: [],
    example: "12",
  };
  const render = (items: CheckItem[]) =>
    renderToStaticMarkup(createElement(ProjectTable, { standard: { ...record, items }, edit: () => assert.fail() }));
  const flat = render([
    sample,
    { ...sample, name: "图例", standard: "记录文字", inputType: "text", example: "虚构示例" },
  ]);
  assert.match(flat, /巡视对象<\/th><th>巡视标准.*操作/);
  assert.match(flat, /1\. 统计标记（个）.*数值.*12.*2\. 记录文字.*文本.*虚构示例/);
  const option = { ...sample, project: "图例核对", standard: "注明标记颜色", options: ["红", "蓝"] };
  const grouped = render([
    {
      ...option,
      name: "出现的颜色",
      inputType: "multiChoice",
      displayType: "check",
      photoMark: true,
      example: "红、蓝",
    },
    { ...option, name: "主色", inputType: "choice", displayType: "dropdown", example: "蓝" },
  ]);
  assert.match(grouped, /巡视对象.*巡视项目.*巡视标准/);
  assert.match(grouped, /rowSpan="2"[^>]*>虚构卡片.*rowSpan="2"[^>]*>图例核对/i);
  assert.match(grouped, /1\. 注明标记颜色.*勾选.*相机标识.*红、蓝.*编辑项目 虚构卡片 出现的颜色/);
  assert.match(grouped, /2\. 注明标记颜色.*下拉.*可选值（单选）.*红\/蓝.*单项示例 · 蓝.*编辑项目 虚构卡片 主色/);
});

test("标准和方案按同一巡视对象的显示顺序跨项目编号，工单与结果仍按项目编号", () => {
  const items = ["A", "B", "C"].flatMap((phase) =>
    ["上段", "下段", "单段"].map(
      (project): CheckItem => ({
        target: project === "单段" ? "虚构仪表乙" : "虚构仪表甲",
        project,
        name: `${project}${phase}相`,
        standard: `${project}${phase}相（伏）`,
        method: "目视",
        inputType: "number",
        options: [],
        example: "12",
      }),
    ),
  );
  const standard = { ...record, items };
  for (const view of [
    createElement(ProjectTable, { standard }),
    createElement(StandardTable, { standards: [standard] }),
  ]) {
    const html = renderToStaticMarkup(view);
    assert.match(html, /rowSpan="6"[^>]*>虚构仪表甲.*rowSpan="3"[^>]*>上段.*rowSpan="3"[^>]*>下段/i);
    assert.deepEqual(html.match(/\d+\. [上下单]段[ABC]相/g), [
      "1. 上段A相",
      "2. 上段B相",
      "3. 上段C相",
      "4. 下段A相",
      "5. 下段B相",
      "6. 下段C相",
      "1. 单段A相",
      "2. 单段B相",
      "3. 单段C相",
    ]);
  }

  const inspection = checkItems(
    items.map((item) => ({
      ...item,
      id: item.name,
      standardId: record.id,
      standardName: record.name,
      standardVersion: record.version,
    })),
    answerValues(),
  );
  for (const view of [
    createElement(TaskItems, { inspection, review: false }),
    createElement(InspectionResults, { group: inspection.groups[0], target: "虚构仪表甲" }),
  ]) {
    assert.match(renderToStaticMarkup(view), /3\. 上段C相.*1\. 下段A相.*3\. 下段C相/);
  }
});
