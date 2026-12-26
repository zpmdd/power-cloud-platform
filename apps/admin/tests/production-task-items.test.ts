import { planWorkRows, searchPlanWork } from "../src/app/dashboard/production/plan-work-items-data";
import {
  changeTask,
  hasTaskFlow,
  hasTaskHistory,
  type Item,
  type Plan,
  type ProductionTask,
  readItem,
  reschedule,
  reviewTasks,
  taskIssues,
} from "../src/app/dashboard/production/production";
import { checkTaskReceipt } from "../src/app/dashboard/production/task-dialog";
import {
  retainsTask,
  taskItemIssue,
  validFrozenItems,
  validSubmission,
} from "../src/app/dashboard/production/task-items";
import { checkReviewReceipt } from "../src/app/dashboard/production/task-operations";
import assert from "node:assert/strict";
import test from "node:test";

const before = { startDate: "2027-10-01", endDate: "2027-10-31" };
const after = { startDate: "2027-11-01", endDate: "2027-11-30" };
const text = { id: "summary", type: "text", label: "虚构摘要" } as const;
const count = { id: "number", type: "integer", label: "虚构次数", min: 0, max: 3 } as const;
const choice: Item = { id: "kind", type: "choice", label: "虚构类别", options: ["甲", "乙"] };
const assign = { action: "assign", role: "operator", at: "2027-09-16T12:00:00+08:00", note: "虚构下达" } as const;
const move = { ...assign, action: "reschedule", before, after, note: "虚构调期" } as const;
const sent = { ...assign, action: "submit", note: "虚构说明一", itemResults: { summary: "虚构资料一" } } as const;
const back = { ...assign, action: "return", role: "reviewer", note: "虚构补充要求" } as const;
const again = { ...sent, note: "虚构说明二", itemResults: { summary: "虚构资料二" } } as const;
const archive = { ...back, action: "archive", note: "" } as const;
const review = { action: "archive", note: "" } as const;
const task: ProductionTask = {
  ...after,
  id: "example",
  stationId: "S1",
  planId: "plan",
  planName: "虚构方案",
  title: "虚构工单",
  category: "虚构整理",
  cycle: "每月",
  items: [text],
  version: 5,
  status: "submitted",
  result: again.note,
  itemResults: { ...again.itemResults },
  history: [assign, move, sent, back, again],
};

function archived(original: ProductionTask): ProductionTask {
  return { ...original, version: original.version + 1, status: "archived", history: [...original.history, archive] };
}

test("旧单可缺省方案版本等快照，单项说明与答案可不同，文本按服务保存的字符核对", () => {
  assert.ok(hasTaskHistory(task));
  assert.ok(
    hasTaskHistory({
      ...task,
      history: [assign, move, sent, back],
      version: 4,
      status: "returned",
      result: sent.note,
      itemResults: sent.itemResults,
    }),
  );
  const items = [text, count, choice];
  const answer = { number: 0, kind: "甲", summary: `\ufeff${"🌱".repeat(999)}` };
  const report = { ...sent, itemResults: answer };
  assert.equal(readItem(text, answer.summary), answer.summary);
  assert.equal(readItem(text, `${answer.summary}字`), undefined);
  assert.equal(readItem(text, "\u0085虚构"), "虚构");
  assert.ok(
    hasTaskHistory({
      ...task,
      history: [assign, move, report],
      version: 3,
      items,
      result: report.note,
      itemResults: { kind: "甲", summary: answer.summary, number: 0 },
    }),
  );
  for (const invalid of [
    { ...answer, number: true },
    { ...answer, number: "0" },
    { ...answer, number: 1.5 },
    { ...answer, number: 4 },
    { ...answer, number: -1 },
    { ...answer, kind: "丙" },
    { ...answer, summary: `${answer.summary}字` },
    { ...answer, summary: "\u0085虚构" },
    { ...answer, extra: "多余" },
    { number: 0, kind: "甲" },
    null,
  ])
    assert.equal(validSubmission(items, invalid, report.note), false);
});

test("冻结执行项不许为空、重复、越界或与类型不符，模板新版不改旧单约束", () => {
  for (const invalid of [
    null,
    [],
    [null],
    [text, text],
    [{ ...text, id: "-a" }],
    [{ ...text, label: " 虚构" }],
    [{ ...text, id: "v".repeat(65) }],
    [{ ...text, options: [] }],
    [{ ...count, min: 4 }],
    [{ ...count, min: -1 }],
    [{ ...count, max: Number.MAX_SAFE_INTEGER + 1 }],
    [{ ...choice, options: [] }],
    [{ ...choice, options: ["甲", "甲"] }],
    [{ ...choice, options: ["乙 "] }],
  ])
    assert.equal(validFrozenItems(invalid), false);
  assert.ok(validFrozenItems([text, count, choice]));
});

test("当前、首轮、退回与末次任一轮答案异常，单审和混批都在发送前指出问题，正常单仍可选", () => {
  const signal = AbortSignal.abort();
  const healthy = { ...task, id: "other" };
  for (const broken of [
    { ...task, itemsIncomplete: true },
    { ...task, items: [] },
    { ...task, itemResults: sent.itemResults },
    { ...task, result: sent.note },
    { ...task, history: [assign, move, { ...sent, itemResults: {} }, back, again] },
    { ...task, history: [assign, move, { ...sent, note: "" }, back, again] },
    { ...task, history: [assign, move, sent, { ...back, itemResults: sent.itemResults }, again] },
    { ...task, history: [assign, move, sent, back, { ...again, itemResults: undefined }] },
  ]) {
    assert.ok(hasTaskFlow(broken));
    assert.ok(taskItemIssue(broken));
    assert.equal(hasTaskHistory(broken), false);
    assert.throws(() => changeTask(signal, "reviewer", broken, review), { status: 409, message: /仅可查看/ });
    assert.throws(() => reviewTasks(signal, "reviewer", "S1", [healthy, broken], review), {
      status: 409,
      message: /第 2 项.*example/,
    });
    assert.ok(hasTaskHistory(healthy));
  }
  const assigned: ProductionTask = {
    ...task,
    ...before,
    version: 1,
    history: [assign],
    status: "assigned",
    result: "",
    itemResults: {},
  };
  assert.ok(hasTaskHistory(assigned));
  assert.throws(() => reschedule(signal, "operator", { ...assigned, result: "虚构残留" }, after, move.note), {
    status: 409,
  });
  assert.throws(() => changeTask(signal, "operator", { ...assigned, items: [] }, sent), { status: 409 });
});

test("调期原月仅由流转还原，缺图和执行项异常分列，别站工单不混入", () => {
  const plan: Plan = { ...task, id: task.planId, name: "虚构新模板", months: [12], items: [count] };
  const broken = { ...task, id: "broken", items: [null] as unknown as Item[], photosUnavailable: true };
  const { rows } = planWorkRows(plan, [
    task,
    broken,
    { ...task, id: "no-image", photosUnavailable: true },
    { ...task, id: "missing", history: [] },
    { ...task, id: "foreign", stationId: "S2" },
  ]);
  assert.equal(rows.length, 5);
  assert.deepEqual(searchPlanWork(rows, "虚构摘要"), [rows[1], rows[3], rows[4]]);
  assert.equal(rows[1].itemIssue, undefined);
  for (const row of rows.slice(1, 4)) {
    assert.equal(row.months, "2027-10");
    assert.equal(row.order?.currentMonth, "2027-11");
    assert.equal(row.order?.missingHistory, false);
  }
  assert.ok(rows[2].itemIssue && rows[2].photoIssue);
  assert.match(taskIssues(broken), /执行项.*原图/);
  assert.equal(rows[3].itemIssue, undefined);
  assert.ok(rows[3].photoIssue);
  assert.equal(rows[4].order?.missingHistory, true);
  assert.equal(rows[4].months, "未记录");
});

test("单审和批审逐单比对冻结项、每轮答案和原件，同步改写末轮与当前值也不承认成功", () => {
  const image = { id: "a".repeat(32), name: "虚构.png", size: 48, mime: "image/png", sha256: "a".repeat(64) } as const;
  const source = { ...task, history: [assign, move, { ...sent, photos: [image] }, back, again] };
  const next = archived(source);
  const other = { ...task, id: "other" };
  const batch = [other, source];
  const first = archived(other);
  assert.ok(retainsTask(source, structuredClone(source)));
  assert.equal(retainsTask(source, { ...source, items: [{ ...text, label: "虚构新标题" }] }), false);
  assert.equal(checkTaskReceipt(source, next, review), next);
  assert.equal(checkReviewReceipt(batch, { tasks: [first, next] }, review).tasks[1], next);
  const mismatch = { status: 502 };
  for (const bad of [
    { ...next, stationId: "S2" },
    { ...next, version: 5 },
    { ...next, items: [] },
    { ...next, items: [{ ...text, label: "虚构新标题" }] },
    { ...next, itemResults: sent.itemResults },
    { ...next, result: "虚构变化" },
    { ...next, photosUnavailable: true },
    {
      ...next,
      history: [assign, move, { ...sent, photos: [image], itemResults: again.itemResults }, back, again, archive],
    },
    {
      ...next,
      history: [assign, move, { ...sent, photos: [{ ...image, sha256: "b".repeat(64) }] }, back, again, archive],
    },
    {
      ...next,
      itemResults: sent.itemResults,
      history: [...source.history.slice(0, 4), { ...again, itemResults: sent.itemResults }, archive],
    },
    { ...next, history: [...source.history, { ...archive, note: "虚构不同意见" }] },
  ]) {
    assert.throws(() => checkTaskReceipt(source, bad, review), mismatch);
    assert.throws(() => checkReviewReceipt(batch, { tasks: [first, bad] }, review), mismatch);
  }
  for (const tasks of [[next, first], [first], [first, next, next], [first, first]]) {
    assert.throws(() => checkReviewReceipt(batch, { tasks }, review), mismatch);
  }
});

test("重交、退回与调期需在原版本上追加一轮且与本次内容一致", () => {
  const returned: ProductionTask = {
    ...task,
    status: "returned",
    history: task.history.slice(0, 4),
    version: 4,
    result: sent.note,
    itemResults: sent.itemResults,
  };
  const submitted: ProductionTask = { ...returned, status: "submitted", history: task.history.slice(0, 3), version: 3 };
  const assigned: ProductionTask = {
    ...task,
    ...before,
    status: "assigned",
    version: 1,
    history: [assign],
    itemResults: {},
    result: "",
  };
  const moved: ProductionTask = { ...assigned, ...after, version: 2, history: [assign, move] };
  assert.equal(checkTaskReceipt(returned, task, again), task);
  assert.equal(checkTaskReceipt(submitted, returned, back), returned);
  assert.equal(checkTaskReceipt(assigned, moved, { ...move, dates: after }), moved);
  assert.throws(() => checkTaskReceipt(returned, task, { ...again, itemResults: sent.itemResults }), { status: 502 });
  assert.throws(() => checkTaskReceipt(submitted, returned, { ...back, note: "虚构不同要求" }), { status: 502 });
  assert.throws(() => checkTaskReceipt(assigned, moved, { ...move, dates: before }), { status: 502 });
});

const original: ProductionTask = {
  ...task,
  ...before,
  version: 1,
  status: "assigned",
  itemResults: {},
  result: "",
  history: [assign],
  taskRevision: "a".repeat(64),
};
const pending = { ...task, taskRevision: "b".repeat(64) };
const submit = { action: "submit", note: sent.note, itemResults: sent.itemResults } as const;

test("改期、文字和带图填报、单审和批审逐单发送原依据，旧工单不新增字段", async (t) => {
  const signal = new AbortController().signal;
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push([init.method, new URL(url).pathname.split("/").at(-1), JSON.parse(String(init.body))]);
    return Response.json({ error: "虚构工单已变化" }, { status: 409 });
  });
  const photos = [{ name: "虚构.png", dataUrl: "data:image/png;base64,AA==" }];
  const second = { ...pending, id: "second", taskRevision: "c".repeat(64) };
  const old = { ...task, id: "old" };
  const reject = (work: Promise<unknown>) => assert.rejects(work, { status: 409, message: "虚构工单已变化" });
  await reject(reschedule(signal, "operator", original, after, move.note));
  await reject(changeTask(signal, "operator", original, submit));
  await reject(changeTask(signal, "operator", original, { ...submit, photos }));
  await reject(changeTask(signal, "reviewer", pending, review));
  await reject(reviewTasks(signal, "reviewer", "S1", [pending, second, old], review));
  await reject(changeTask(signal, "reviewer", old, review));
  const basis = { version: 1, taskRevision: original.taskRevision };
  assert.deepEqual(calls, [
    ["PUT", task.id, { ...after, ...basis, reason: move.note }],
    ["POST", "actions", { ...submit, ...basis }],
    ["POST", "submissions", { ...submit, photos, ...basis }],
    ["POST", "actions", { ...review, version: 5, taskRevision: pending.taskRevision }],
    [
      "POST",
      "review",
      {
        ...review,
        items: [
          { id: task.id, version: 5, taskRevision: pending.taskRevision },
          { id: "second", version: 5, taskRevision: second.taskRevision },
          { id: "old", version: 5 },
        ],
      },
    ],
    ["POST", "actions", { ...review, version: 5 }],
  ]);
});

test("依据仅缺省可兼容，非法工单不改期、不办理、不参与批审，不能用作归档回执", (t) => {
  const signal = new AbortController().signal;
  const calls = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  for (const value of [undefined, null, 1, "", "a".repeat(63), "b".repeat(65), "A".repeat(64), `${"a".repeat(64)}\n`]) {
    const invalid = { ...original, taskRevision: value } as ProductionTask;
    assert.equal(hasTaskHistory(invalid), false);
    assert.match(taskIssues(invalid), /依据无效/);
    assert.throws(() => reschedule(signal, "operator", invalid, after, move.note), { status: 409 });
    assert.throws(() => changeTask(signal, "operator", invalid, submit), { status: 409 });
    assert.throws(() => reviewTasks(signal, "reviewer", "S1", [pending, { ...invalid, id: "other" }], review), {
      status: 409,
      message: /第 2 项/,
    });
    assert.throws(
      () => checkTaskReceipt(pending, { ...archived(task), taskRevision: value } as ProductionTask, review),
      { status: 502 },
    );
  }
  assert.equal(calls.mock.callCount(), 0);
});

test("勾选、详情同版换依据或丢失依据需重选，办理成功须换新依据，归档可省略", () => {
  assert.equal(retainsTask(pending, { ...pending }), true);
  assert.equal(retainsTask(pending, task), false);
  assert.equal(retainsTask(task, pending), false);
  assert.equal(retainsTask(pending, { ...pending, taskRevision: "d".repeat(64) }), false);
  const moved = { ...original, ...after, version: 2, history: [assign, move] };
  const change = { ...move, dates: after };
  assert.throws(() => checkTaskReceipt(original, moved, change), { status: 502 });
  const fresh = { ...moved, taskRevision: "f".repeat(64) };
  assert.equal(checkTaskReceipt(original, fresh, change), fresh);
  const returned: ProductionTask = { ...task, status: "returned", version: 6, history: [...task.history, back] };
  assert.throws(() => checkReviewReceipt([pending], { tasks: [returned] }, back), { status: 502 });
  const next = { ...returned, taskRevision: "e".repeat(64) };
  assert.equal(checkReviewReceipt([pending], { tasks: [next] }, back).tasks[0], next);
  assert.throws(() => checkTaskReceipt(pending, archived(pending), review), { status: 502 });
  const done = archived(task);
  assert.equal(checkTaskReceipt(pending, done, review), done);
});
