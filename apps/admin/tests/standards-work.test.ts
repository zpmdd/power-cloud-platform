import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { CheckItem, Standard } from "../src/app/dashboard/standards/shared";
import { ProjectTable, StandardTree } from "../src/app/dashboard/standards/standard-tables";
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
  assert.match(grouped, /勾选.*相机标识.*红、蓝.*编辑项目 虚构卡片 出现的颜色/);
  assert.match(grouped, /下拉.*红、蓝.*<td>蓝<\/td>.*编辑项目 虚构卡片 主色/);
});
