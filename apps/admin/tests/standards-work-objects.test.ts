import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { StandardDiff } from "../src/app/dashboard/standards/changes";
import { type CheckItem, objectKey, type Standard } from "../src/app/dashboard/standards/shared";
import { ProjectTable } from "../src/app/dashboard/standards/standard-tables";
import { answerValues, checkItems } from "../src/app/dashboard/tasks/_components/answers";
import {
  type InspectionPosition,
  InspectionPositions,
  reviewChildren,
  TaskItems,
} from "../src/app/dashboard/tasks/_components/work-fields";
import type { InspectionItem, Task } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const reading: CheckItem = {
  target: "虚构仪表",
  project: "分相读数",
  name: "甲相",
  standard: "甲相电压（伏）",
  inputType: "number",
  method: "目视",
  options: [],
  example: "12",
};
const meter: InspectionItem = {
  ...reading,
  id: "sample-reading",
  standardId: "sample-standard",
  standardName: "虚构读数核对",
  standardVersion: 1,
};

test("同名设备按编号分开显示，标准版本比较能看出逐项归属变化", () => {
  const device = { kind: "device", id: "sample-1", name: "虚构面板" } as const;
  const other = { ...device, id: "sample-2" };
  const before: Standard = {
    id: meter.standardId,
    name: meter.standardName,
    version: 1,
    inspectionType: "设备",
    deviceType: "虚构面板",
    stationId: "sample",
    at: "2027-01-01T09:00:00+08:00",
    reason: "虚构样例",
    role: "operator",
    sortOrder: 1,
    items: [{ ...reading, inspectionObject: device }],
  };
  const after = { ...before, version: 2, items: [{ ...reading, inspectionObject: other }] };
  const changes = renderToStaticMarkup(createElement(StandardDiff, { before, after }));
  assert.match(changes, /所属设备或区域.*sample-1.*sample-2/);
  const html = renderToStaticMarkup(
    createElement(ProjectTable, { standard: { ...after, items: [...before.items, ...after.items] } }),
  );
  assert.match(html, /虚构面板（sample-1）.*甲相电压.*虚构面板（sample-2）.*甲相电压/);
});

test("复核按工单和子对象恢复项目，区分同名巡视项、分相结果及未归属旧项", () => {
  const area = { kind: "area", name: "虚构甲区" } as const;
  const other = { ...area, name: "虚构乙区" };
  const items: InspectionItem[] = [
    { ...meter, inspectionObject: area },
    { ...meter, id: "sample-other", inspectionObject: other },
    { ...meter, id: "sample-phase", inspectionObject: area, name: "乙相", standard: "乙相电压（伏）" },
    { ...meter, id: "sample-old" },
  ].map((item) => ({ ...item, inspectionType: "区域", inspectionAreas: [area.name, other.name] }));
  const answers = items.map((item, i) => ({ itemId: item.id, value: String(21 + i) }));
  const inspection = checkItems(items, answerValues(answers));
  const children = reviewChildren(inspection.groups[0]);
  assert.deepEqual(
    Array.from(children.values(), (c) => [c.label, c.filled, c.total]),
    [
      ["区域 · 虚构甲区", 2, 2],
      ["区域 · 虚构乙区", 1, 1],
      ["未归属 · 虚构仪表", 1, 1],
    ],
  );
  const task: Task = {
    id: "sample-task",
    planId: "sample-plan",
    stationId: "sample",
    title: "虚构任务",
    version: 4,
    status: "submitted",
    result: "虚构记录",
    inspectionItems: items,
    answers,
    history: [
      { action: "assign", role: "operator", at: "2027-01-01T08:00:00+08:00", note: "" },
      { action: "submit", role: "operator", at: "2027-01-01T09:00:00+08:00", note: "虚构初填", answers },
      { action: "return", role: "reviewer", at: "2027-01-01T10:00:00+08:00", note: "补充说明" },
      { action: "submit", role: "operator", at: "2027-01-01T11:00:00+08:00", note: "虚构记录", answers },
    ],
  };
  const positions = new WeakMap<Task, InspectionPosition>();
  const render = (current: Task) =>
    renderToStaticMarkup(
      createElement(
        InspectionPositions.Provider,
        { value: positions },
        createElement(TaskItems, { inspection, review: true, task: current }),
      ),
    );
  positions.set(task, { index: 0, child: objectKey(area) });
  const next = { ...task, id: "sample-next" };
  positions.set(next, { index: 0, child: objectKey(other) });
  const second = render(next);
  assert.match(second, /已填齐.*甲相电压（伏）.*>22</);
  assert.doesNotMatch(second, /乙相电压（伏）|>24</);
  const first = render(task);
  assert.match(
    first,
    /aria-expanded="true".*aria-pressed="true".*甲相电压（伏）.*>21<.*乙相电压（伏）.*>23<.*本对象历史填报 · V2/,
  );
  assert.doesNotMatch(first, />22<|>24</);
});
