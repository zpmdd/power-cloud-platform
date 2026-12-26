import { reviewTasks } from "../src/app/dashboard/tasks/_components/batch-review";
import { PendingReceipt, taskAction } from "../src/app/dashboard/tasks/_components/task-action";
import { taskIssue, taskVersionKey } from "../src/app/dashboard/tasks/_components/task-history";
import type { Task } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const signal = new AbortController().signal;
const at = "2027-03-01T08:00:00+08:00";
const note = "虚构核对意见";
const assign = { action: "assign", role: "operator", at, note: "虚构派单" } as const;
const initial: Task = {
  id: "sample",
  stationId: "S1",
  title: "虚构巡检",
  planId: "sample-plan",
  status: "assigned",
  version: 1,
  result: "",
  history: [assign],
  taskRevision: "a".repeat(64),
};
const submitted: Task = {
  ...initial,
  status: "submitted",
  version: 2,
  result: note,
  taskRevision: "b".repeat(64),
  history: [assign, { action: "submit", role: "operator", at, note }],
};
const returned: Task = {
  ...submitted,
  status: "returned",
  version: 3,
  taskRevision: "c".repeat(64),
  history: [...submitted.history, { action: "return", role: "reviewer", at, note }],
};
const review = (task: Task) =>
  taskAction(signal, "reviewer", "S1", task, { action: "return", note, photos: [], answers: [] });
const batch = (...tasks: Task[]) => reviewTasks("reviewer", "S1", { action: "return", tasks }, note, signal);
const legacy = (task: Task) => {
  const old = { ...task };
  delete old.taskRevision;
  return old;
};

test("填报、单审、批审逐单携带上次回执依据，旧单不增加字段", async (t) => {
  const calls: unknown[] = [];
  const results = [submitted, returned, { tasks: [returned, { ...legacy(returned), id: "other" }] }, legacy(returned)];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return Response.json(results.shift());
  });
  const next = await taskAction(signal, "operator", "S1", initial, { action: "submit", note, answers: [], photos: [] });
  assert.deepEqual(await review(next), returned);
  await batch(next, { ...legacy(next), id: "other" });
  await review(legacy(next));
  assert.deepEqual(calls, [
    { action: "submit", note, version: 1, taskRevision: initial.taskRevision },
    { action: "return", note, version: 2, taskRevision: submitted.taskRevision },
    {
      action: "return",
      note,
      items: [
        { id: "sample", version: 2, taskRevision: submitted.taskRevision },
        { id: "other", version: 2 },
      ],
    },
    { action: "return", note, version: 2 },
  ]);
});

test("同号同版换依据须重选，标识非法仅可查看，不得按旧单发出请求", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const key = taskVersionKey(submitted);
  assert.equal(taskVersionKey({ ...submitted }), key);
  assert.notEqual(taskVersionKey({ ...submitted, taskRevision: "f".repeat(64) }), key);
  assert.notEqual(taskVersionKey(legacy(submitted)), key);
  for (const value of [undefined, null, 0, "", "A".repeat(64), "a".repeat(63), "a".repeat(65), `${"a".repeat(64)}\n`]) {
    const bad = { ...submitted, taskRevision: value } as Task;
    assert.match(taskIssue(bad)?.reason ?? "", /版本依据/);
    await assert.rejects(review(bad), { status: 409 });
    await assert.rejects(batch(submitted, { ...bad, id: "other" }), { status: 409 });
  }
  await assert.rejects(batch({ ...submitted, stationId: "S2" }), { status: 403 });
  await assert.rejects(reviewTasks("manager", "S1", { action: "archive", tasks: [submitted] }, note, signal), {
    status: 403,
  });
  assert.equal(fetch.mock.callCount(), 0);
});

test("收到冲突不重放，不把未换依据、丢失依据或另一份同版记录的回执当成成功", async (t) => {
  let response: Task | undefined;
  const calls = t.mock.method(globalThis, "fetch", async (url: string) => {
    if (!response) return Response.json({ error: "虚构任务已变更" }, { status: 409 });
    return Response.json(url.endsWith("/review") ? { tasks: [response] } : response);
  });
  await assert.rejects(review(submitted), { status: 409, message: "虚构任务已变更" });
  await assert.rejects(batch(submitted), { status: 409, message: "虚构任务已变更" });
  assert.equal(calls.mock.callCount(), 2);
  for (const changed of [
    legacy(returned),
    { ...returned, taskRevision: "invalid" },
    { ...returned, taskRevision: submitted.taskRevision },
    { ...returned, history: [{ ...assign, note: "不同的虚构派单" }, ...returned.history.slice(1)] },
  ]) {
    response = changed;
    await assert.rejects(review(submitted), PendingReceipt);
    await assert.rejects(batch(submitted), { status: 409 });
  }
  assert.equal(calls.mock.callCount(), 10);
});

test("填报回执已见新版但原图未核，后续只读核对不能接受另一份同号同版记录", async (t) => {
  const photo = { id: "demo", name: "虚构.png", mime: "image/png", size: 45, sha256: "0".repeat(64) } as const;
  const before = {
    ...returned,
    photos: [photo],
    history: [assign, { ...submitted.history[1], photos: [photo] }, returned.history[2]],
  };
  const after = {
    ...submitted,
    version: 4,
    photos: [photo],
    history: [...before.history, { ...submitted.history[1], photos: [photo] }],
  };
  const operation = { action: "submit" as const, note, answers: [], photos: [photo] };
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(init.method ?? "");
    if (init.method === "POST") return Response.json(after);
    if (url.endsWith("/tasks")) return Response.json([{ ...after, taskRevision: "d".repeat(64) }]);
    return Response.json({ error: "虚构暂不可读" }, { status: 503 });
  });
  const send = (readOnly = false, expected?: string) =>
    taskAction(signal, "operator", "S1", before, operation, readOnly, expected);
  await assert.rejects(send(), { name: "Error", taskRevision: after.taskRevision, message: /沿用图/ });
  await assert.rejects(send(true, after.taskRevision), /未找到与本次操作相符/);
  assert.deepEqual(calls, ["POST", "GET", "GET"]);
});

test("单张和批量归档可留空意见，第二张使用自己的原单依据", async (t) => {
  const other = { ...submitted, id: "other", taskRevision: "d".repeat(64) };
  const archive = (task: Task): Task => ({
    ...legacy(task),
    status: "archived",
    version: 3,
    history: [...task.history, { action: "archive", role: "reviewer", note: "", at }],
  });
  const final = [archive(submitted), archive(other)];
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return Response.json(url.endsWith("/review") ? { tasks: final } : final[0]);
  });
  const operation = { action: "archive" as const, note: "", answers: [], photos: [] };
  assert.deepEqual(await taskAction(signal, "reviewer", "S1", submitted, operation), final[0]);
  assert.deepEqual(
    await reviewTasks("reviewer", "S1", { action: "archive", tasks: [submitted, other] }, "", signal),
    final,
  );
  assert.deepEqual(calls, [
    { action: "archive", note: "", version: 2, taskRevision: submitted.taskRevision },
    {
      action: "archive",
      note: "",
      items: [submitted, other].map(({ id, taskRevision }) => ({ id, version: 2, taskRevision })),
    },
  ]);
  final[0].taskRevision = submitted.taskRevision;
  await assert.rejects(taskAction(signal, "reviewer", "S1", submitted, operation), PendingReceipt);
  final[0].taskRevision = "e".repeat(64);
  assert.deepEqual(await taskAction(signal, "reviewer", "S1", submitted, operation), final[0]);
});
