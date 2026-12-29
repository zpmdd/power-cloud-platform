import { createElement, Fragment } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { answerValues, checkItems } from "../src/app/dashboard/tasks/_components/answers";
import {
  hasTaskItems,
  hasWithdrawal,
  needsOriginalCheck,
  taskIssue,
} from "../src/app/dashboard/tasks/_components/task-history";
import { TaskFacts, TaskItems } from "../src/app/dashboard/tasks/_components/work-fields";
import { WorkTabs } from "../src/app/dashboard/tasks/_components/work-tabs";
import { workStatus } from "../src/app/dashboard/tasks/_components/work-task";
import type { Answer, InspectionItem, Task } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const base = {
  standardId: "card",
  standardName: "虚构图卡标准",
  standardVersion: 2,
  target: "图例",
  standard: "标记与图例一致",
  method: "逐项对照",
  example: "",
};
const items: InspectionItem[] = [
  { ...base, id: "color", name: "颜色", inputType: "choice", options: ["蓝", "黄"] },
  { ...base, id: "marks", name: "标记", inputType: "multiChoice", options: ["圆", "方"] },
  { ...base, id: "offset", name: "偏移", inputType: "number", options: [], example: "1.1234567" },
  { ...base, id: "note", name: "标记", inputType: "text", options: [] },
];
const answers: Answer[] = [
  { itemId: "color", value: "蓝" },
  { itemId: "marks", value: ["方", "圆"] },
  { itemId: "offset", value: "-0.123456" },
  { itemId: "note", value: "虚构备注" },
];
const assign = { action: "assign", role: "operator", at: "2027-01-02T08:00:00+08:00", note: "虚构派单" } as const;
const submit = { ...assign, action: "submit", note: "虚构记录" } as const;
const returned = { ...assign, action: "return", role: "reviewer", note: "补充备注" } as const;
const text: Task = {
  id: "sample-01",
  stationId: "S1",
  planId: "sample",
  title: "虚构图卡巡检",
  status: "submitted",
  result: submit.note,
  version: 2,
  history: [assign, submit],
};
const form: Task = {
  ...text,
  id: "sample-02",
  planVersion: 1,
  inspectionItems: items,
  answers,
  history: [assign, { ...submit, answers: [...answers].reverse() }],
};

test("派单依据不足时单列核对提醒，保留原流程且不影响相邻任务与旧文字单", () => {
  const legacy = { ...form, itemsUnverified: true };
  assert.equal(needsOriginalCheck(legacy), true);
  assert.equal(taskIssue(legacy), undefined);
  assert.equal(needsOriginalCheck({ ...legacy, version: 1, status: "assigned", history: [assign], answers: [] }), true);
  assert.equal(
    needsOriginalCheck({ ...legacy, version: 3, status: "returned", history: [...legacy.history, returned] }),
    true,
  );
  assert.equal(needsOriginalCheck({ ...text, itemsUnverified: true }), false);
  assert.deepEqual([form, legacy, text].filter(needsOriginalCheck), [legacy]);
});

test("已确认项目或流转不完整时优先显示只读原因", () => {
  for (const damaged of [
    { ...form, itemsUnverified: true, itemsIncomplete: true },
    { ...form, itemsUnverified: true, history: [] },
    { ...form, itemsUnverified: true, inspectionItems: items.slice(1) },
  ]) {
    assert.equal(needsOriginalCheck(damaged), false);
    assert.ok(taskIssue(damaged));
  }
});

test("旧文字单、首次派单和旧版数值示例可读，项目编号和答案顺序互相独立", () => {
  assert.equal(taskIssue(text), undefined);
  assert.equal(taskIssue({ ...text, inspectionItems: [], answers: [] }), undefined);
  assert.ok(hasTaskItems({ inspectionItems: null }));
  assert.equal(taskIssue({ ...form, version: 1, status: "assigned", history: [assign], answers: [] }), undefined);
  assert.ok(hasTaskItems({ inspectionItems: items, history: [assign] }));
  assert.equal(taskIssue(form), undefined);
  assert.equal(taskIssue({ ...form, history: [...form.history, returned], version: 3, status: "returned" }), undefined);
});

test("明示缺项或旧服务丢失部分项目时，单审、批审与退回重提共用只读判断", () => {
  const partial = { ...form, id: "sample-03", inspectionItems: items.slice(0, -1) };
  for (const row of [
    { ...form, itemsIncomplete: true },
    { ...partial, itemsIncomplete: true },
    partial,
    { ...partial, answers: undefined },
    { ...partial, history: text.history },
    { ...partial, answers: undefined, history: text.history },
    { ...text, answers },
    { ...text, history: form.history },
    { ...text, planVersion: 1 },
  ]) {
    const before = structuredClone(row);
    assert.deepEqual(taskIssue(row), { historyIncomplete: false, itemsIncomplete: true, reason: "巡检项目资料不完整" });
    assert.equal(
      taskIssue({ ...row, history: [...row.history, returned], status: "returned", version: 3 })?.itemsIncomplete,
      true,
    );
    assert.deepEqual(row, before);
  }
  assert.deepEqual(
    [partial, form, text].filter((task) => !taskIssue(task)),
    [form, text],
  );
  assert.equal(hasTaskItems({ inspectionSnapshot: "a".repeat(64) }), false);
});

function checkedArchive() {
  const revised = [...answers.slice(0, -1), { itemId: "note", value: "已补充" }];
  const history = [...form.history, returned, { ...submit, answers: revised }];
  const next = { ...form, answers: [...revised].reverse(), version: 4, history };
  assert.equal(taskIssue(next), undefined);
  const archive = { ...returned, action: "archive" } as const;
  const archived: Task = { ...next, version: 5, status: "archived", history: [...history, archive] };
  assert.equal(taskIssue(archived), undefined);
  return { next, history, archived };
}

test("虚构归档巡检的清单状态与已选详情签的单号、版次和原项目相符", () => {
  const { archived } = checkedArchive();
  assert.equal(hasWithdrawal(archived), false);
  assert.equal(workStatus(archived), "审核通过 · 已归档");
  const inspection = checkItems(archived.inspectionItems, answerValues(archived.answers ?? []));
  const html = renderToStaticMarkup(
    createElement(WorkTabs, {
      listTitle: "新建任务列表",
      tabs: [text, archived],
      current: archived,
      locked: false,
      title: () => "查看详情",
      select: () => undefined,
      close: () => undefined,
      list: null,
      detail: createElement(
        Fragment,
        null,
        createElement(TaskFacts, { task: archived, stationName: "虚构示例电站" }),
        createElement(TaskItems, { task: archived, inspection, review: false }),
      ),
    }),
  );
  assert.match(html, /aria-selected="false"[^>]*>查看详情 · #sample-01<\/button>/);
  assert.match(html, /aria-selected="true"[^>]*>查看详情 · #sample-02<\/button>/);
  assert.match(html, /<p[^>]*>#sample-02 · V5<\/p>/);
  assert.match(html, /任务状态<\/dt><dd[^>]*>审核通过 · 已归档<\/dd>/);
  assert.match(html, /巡检方案<\/dt><dd[^>]*>sample · V1<\/dd>/);
  assert.match(html, /虚构图卡标准 · V2<\/button>.*<td>4 \/ 4<\/td>/);
});

test("已提交的每一次答案必须与派单项目一一对应，当前值必须与最后一次重提一致", () => {
  const { next, history } = checkedArchive();
  assert.equal(taskIssue({ ...next, answers })?.itemsIncomplete, true);
  for (const bad of [
    undefined,
    [],
    answers.slice(1),
    [...answers, answers[0]],
    [answers[1], ...answers.slice(1)],
    [{ itemId: "other", value: "蓝" }, ...answers.slice(1)],
  ]) {
    assert.equal(hasTaskItems({ ...form, answers: bad }), false);
    assert.equal(hasTaskItems({ ...form, history: [assign, { ...submit, answers: bad }] }), false);
    const earlier = [assign, { ...submit, answers: bad }, ...history.slice(2)];
    assert.equal(taskIssue({ ...next, history: earlier })?.itemsIncomplete, true);
  }
});

test("当前和历史答案一致时仍须核对录入类型、选项和取值范围", () => {
  for (const bad of [
    { itemId: "color", value: "白" },
    { itemId: "marks", value: [] },
    { itemId: "marks", value: ["圆", "圆"] },
    { itemId: "marks", value: ["圆", "三角"] },
    { itemId: "offset", value: "1.1234567" },
    { itemId: "note", value: "  " },
    { itemId: "note", value: "字".repeat(301) },
  ]) {
    const invalid = answers.map((answer) => (answer.itemId === bad.itemId ? bad : answer));
    assert.equal(
      hasTaskItems({ ...form, answers: invalid, history: [assign, { ...submit, answers: invalid }] }),
      false,
    );
  }
});

test("项目字段残缺、选项重复或标准版本无效时禁止处理，仍保留独立流转提示", () => {
  assert.equal(hasTaskItems({ ...form, planVersion: 0 }), false);
  for (const inspectionItems of [null, undefined, []])
    assert.equal(hasTaskItems({ planVersion: 1, inspectionItems }), false);
  for (const field of ["standard", "name", "method", "target", "standardName", "standardId", "options"]) {
    const first = { ...items[0] };
    Reflect.deleteProperty(first, field);
    assert.equal(hasTaskItems({ ...form, inspectionItems: [first, ...items.slice(1)] }), false, field);
  }
  for (const first of [null, items[1], { ...items[0], standardVersion: 0 }, { ...items[0], options: ["蓝", "蓝"] }]) {
    assert.equal(hasTaskItems({ ...form, inspectionItems: [first, ...items.slice(1)] }), false);
  }
  assert.equal(taskIssue({ ...form, history: [] })?.reason, "流转记录不完整");
  assert.equal(taskIssue({ ...form, history: [], itemsIncomplete: true })?.reason, "流转记录和巡检项目资料不完整");
});
