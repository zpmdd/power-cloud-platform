import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { objectKey } from "../src/app/dashboard/standards/shared";
import { answerValues, checkItems } from "../src/app/dashboard/tasks/_components/answers";
import {
  completionItems,
  completionValues,
  latestRecord,
  recordForSubmit,
} from "../src/app/dashboard/tasks/_components/inspection-record";
import { ObjectCompletion } from "../src/app/dashboard/tasks/_components/object-completion";
import { matchesTaskAction } from "../src/app/dashboard/tasks/_components/task-action";
import { InspectionPositions, TaskItems } from "../src/app/dashboard/tasks/_components/work-fields";
import type { InspectionItem, Task } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const panel = { kind: "device", id: "sample-panel", name: "虚构面板" } as const;
const first: InspectionItem = {
  id: "sample-a",
  standardId: "sample-check",
  standardName: "虚构读数标准",
  standardVersion: 1,
  target: "虚构面板",
  inspectionObject: panel,
  name: "甲相",
  standard: "虚构甲相读数",
  method: "虚构示例",
  inputType: "number",
  options: [],
  example: "20",
};
const items: InspectionItem[] = [
  first,
  { ...first, id: "sample-v2", standardVersion: 2 },
  { ...first, id: "sample-b", name: "乙相", standard: "虚构乙相读数" },
  { ...first, id: "sample-other", inspectionObject: { ...panel, id: "sample-second" } },
  { ...first, id: "sample-old", inspectionObject: undefined },
  { ...first, id: "sample-area", standardId: "sample-round", inspectionObject: { kind: "area", name: "虚构区域" } },
];

test("虚构派单按标准版本和明确归属各登记一次，保持首项顺序与独立填写进度", () => {
  assert.deepEqual(
    completionItems(items).map((item) => item.id),
    ["sample-a", "sample-v2", "sample-other", "sample-area"],
  );
  const choices = new Map([
    ["sample-area", true],
    ["sample-v2", false],
    ["sample-a", true],
  ]);
  const record = recordForSubmit("", "", [], items, choices);
  assert.deepEqual(record, {
    objectCompletion: [
      { itemId: "sample-a", completed: true },
      { itemId: "sample-v2", completed: false },
      { itemId: "sample-area", completed: true },
    ],
  });
  const inspection = checkItems(items, answerValues());
  assert.deepEqual(
    inspection.groups.map((g) => g.rows.length),
    [4, 1, 1],
  );
  assert.equal(inspection.remaining, items.length);
  const form = renderToStaticMarkup(
    createElement(ObjectCompletion, { items, values: choices, change: () => undefined }),
  );
  assert.equal(form.match(/<select /g)?.length, 4);
  assert.match(form, /aria-label="子对象登记规则"/);
  assert.doesNotMatch(form, /退回后须重选/);
  assert.match(form, /选填.*sample-panel.*已完成.*V2.*selected="">未完成.*sample-second.*selected="">未登记/);
});

const answers = items.map(({ id }, i) => ({ itemId: id, value: String(20 + i) }));
const returned: Task = {
  id: "sample-task",
  stationId: "sample",
  planId: "sample-plan",
  title: "虚构检查",
  inspectionItems: items,
  answers,
  result: "虚构初报",
  status: "returned",
  version: 3,
  history: [
    { action: "assign", role: "operator", at: "2028-04-01T08:00:00+08:00", note: "" },
    {
      action: "submit",
      role: "operator",
      at: "2028-04-01T09:00:00+08:00",
      note: "虚构初报",
      answers,
      inspectionRecord: { objectCompletion: [{ itemId: first.id, completed: true }] },
    },
    { action: "return", role: "reviewer", at: "2028-04-01T10:00:00+08:00", note: "虚构补充说明" },
  ],
};

test("虚构复核树区分已填齐与明确未完成，历史保留当次登记", () => {
  const record = recordForSubmit("", "", [], items, new Map([[first.id, false]]));
  const task: Task = {
    ...returned,
    version: 4,
    status: "submitted",
    result: "虚构补报",
    history: [
      ...returned.history,
      {
        action: "submit",
        role: "operator",
        at: "2028-04-01T11:00:00+08:00",
        note: "虚构补报",
        answers,
        inspectionRecord: record,
      },
    ],
  };
  assert.ok(matchesTaskAction(returned, task, "operator", "submit", task.result, answers, record));
  const inspection = checkItems(items, answerValues(answers));
  const positions = new WeakMap([[task, { index: 0, child: objectKey(panel) }]]);
  const html = renderToStaticMarkup(
    createElement(
      InspectionPositions.Provider,
      { value: positions },
      createElement(TaskItems, { inspection, review: true, task }),
    ),
  );
  const text = html.replace(/<[^>]*>/g, "");
  assert.match(
    text,
    /子对象状态填报情况.*sample-panel）未完成已填齐.*sample-second）未登记已填齐.*未归属 · 虚构面板已填齐/,
  );
  assert.match(text, /子对象状态：未完成.*虚构甲相读数.*虚构乙相读数.*本对象历史填报 · V2.*子对象状态：已完成/);
});

test("虚构重提保留时间和照片对应关系，新一轮未登记时省略对象状态并核对回执", () => {
  const photos = [{ id: "sample-photo", name: "虚构示例图", mime: "image/png" as const, size: 25 }];
  const record = recordForSubmit("2028-04-01T10:15", "2028-04-01T10:45", [first.id], items, new Map());
  assert.deepEqual(record, { start: "2028-04-01T10:15:00", end: "2028-04-01T10:45:00", photoItems: [first.id] });
  const task: Task = {
    ...returned,
    version: 4,
    status: "submitted",
    result: "虚构复查",
    photos,
    history: [
      ...returned.history,
      {
        action: "submit",
        role: "operator",
        at: "2028-04-01T11:00:00+08:00",
        note: "虚构复查",
        answers,
        photos,
        inspectionRecord: record,
      },
    ],
  };
  assert.ok(matchesTaskAction(returned, task, "operator", "submit", task.result, answers, record));
  const html = renderToStaticMarkup(
    createElement(ObjectCompletion, { items, values: completionValues(latestRecord(task)) }),
  );
  assert.equal(html.match(/未登记/g)?.length, 4);
  assert.doesNotMatch(html, /选填|子对象登记规则|<select /);
});
