import {
  type ApprovalBatch,
  batchEnabled,
  canIssue,
  matchesBatch,
  matchesIssuedTask,
  pendingApproval,
  reviewApprovalBatch,
  validBatchNote,
} from "../src/app/dashboard/production/approval-batch";
import { type ApprovalRequest, displayApprovalNote } from "../src/app/dashboard/production/preapproval";
import type { Plan, Production, ProductionTask } from "../src/app/dashboard/production/production";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "S1";
const plan: Plan = {
  stationId,
  id: "demo-plan",
  name: "虚构生产方案",
  version: 1,
  title: "虚构资料汇总",
  category: "资料",
  cycle: "每月",
  description: "示例",
  months: [12],
  items: [
    { id: "text", type: "text", label: "虚构备注" },
    { id: "type", type: "choice", label: "虚构分类", options: ["甲", "乙"] },
  ],
};
const production: Production = { stationId, plans: [plan], tasks: [], batchApproval: true };
const dates = { startDate: "2028-12-30", endDate: "2029-01-02" };
const at = "2028-12-20T12:00:00+08:00";
function pending(id: string): ApprovalRequest {
  const source = {
    ...dates,
    planId: plan.id,
    planName: plan.name,
    planVersion: 1,
    project: "虚构原项目",
    title: plan.title,
    category: plan.category,
    cycle: plan.cycle,
    description: plan.description,
    items: plan.items,
    note: "虚构提请",
    version: 1,
    taskId: null,
    status: "pending",
  } as const;
  return {
    ...source,
    id,
    stationId,
    requestId: `source-${id}`,
    history: [{ ...source, action: "submit", role: "operator", at }],
  };
}
const a = pending("demo-first");
const b = pending("demo-second");
const batch: ApprovalBatch = {
  stationId,
  requestId: "demo-batch",
  requests: [a, b],
  action: "approve",
  note: "  \uFEFF虚构预审\u0085  ",
};

function completed(source: ApprovalBatch, note = "\uFEFF虚构预审"): ApprovalBatch {
  const { action } = source;
  const requests = source.requests.map((row) => {
    const history = row.history;
    assert.ok(history?.length);
    const state = {
      status: action === "approve" ? "approved" : "returned",
      version: row.version + 1,
      taskId: action === "approve" ? `task-${row.id}` : null,
    } as const;
    return {
      ...row,
      ...state,
      history: [...history, { ...history[history.length - 1], ...state, role: "reviewer", action, note, at } as const],
    };
  });
  return { ...source, note, requests };
}
const receipt = completed(batch, "\uFEFF虚构预审");

function issued(row: ApprovalRequest): ProductionTask {
  assert.ok(row.taskId);
  const project = "虚构下达时项目";
  return {
    ...dates,
    stationId,
    project,
    id: row.taskId,
    planId: plan.id,
    planVersion: 1,
    planName: plan.name,
    approvalRequestId: row.id,
    title: plan.title,
    description: row.description,
    category: plan.category,
    cycle: plan.cycle,
    items: plan.items,
    version: 1,
    status: "assigned",
    itemResults: {},
    result: "",
    history: [
      {
        action: "assign",
        role: "reviewer",
        note: plan.name,
        at,
        project,
        approvalRequestId: row.id,
        planVersion: 1,
        description: row.description,
      },
    ],
  };
}

test("批量预审只接受明确能力和本站审核员，过期的送审方案仍可退回", () => {
  assert.ok(batchEnabled(production, stationId, "reviewer"));
  assert.equal(batchEnabled({ ...production, batchApproval: undefined }, stationId, "reviewer"), false);
  assert.equal(batchEnabled(production, "S2", "reviewer"), false);
  for (const role of ["operator", "manager"] as const) assert.equal(batchEnabled(production, stationId, role), false);
  assert.ok(pendingApproval(a, stationId) && canIssue(a, [plan]));
  assert.equal(pendingApproval(a, "S2"), false);
  assert.equal(pendingApproval({ ...a, history: [] }, stationId), false);
  assert.equal(pendingApproval(receipt.requests[0], stationId), false);
  assert.equal(canIssue(a, [{ ...plan, version: 2 }]), false);
  assert.equal(canIssue(a, [{ ...plan, items: [plan.items[0]] }]), false);
  assert.ok(validBatchNote("approve", ""));
  assert.equal(validBatchNote("return", " \n "), false);
  assert.ok(validBatchNote("return", "字".repeat(1000)));
  assert.equal(validBatchNote("approve", "字".repeat(1001)), false);
});

test("逐笔核对顺序、原历史、申请说明、末条意见、版本和唯一工单", () => {
  assert.ok(matchesBatch(batch, receipt));
  const [one, two] = receipt.requests;
  for (const change of [
    { stationId: "S2" },
    { requestId: "other" },
    { note: batch.note },
    { requests: [two, one] },
    { requests: [one] },
    { requests: [one, one] },
    { requests: [one, { ...two, id: one.id }] },
  ])
    assert.equal(matchesBatch(batch, { ...receipt, ...change }), false);
  for (const change of [
    { stationId: "S2" },
    { version: 1 },
    { note: receipt.note },
    { requestId: a.requestId },
    { taskId: null },
    { history: two.history?.map((entry, i) => (i ? entry : { ...entry, createdPlan: true })) },
    { history: two.history?.map((entry, i) => (i ? { ...entry, note: "其他" } : entry)) },
    { history: two.history?.map((entry, i) => (i ? entry : { ...entry, at: "2028-12-19T12:00:00+08:00" })) },
    { history: two.history?.map((entry) => ({ ...entry, planId: "other" })), planId: "other" },
    { taskId: one.taskId, history: two.history?.map((entry, i) => (i ? { ...entry, taskId: one.taskId } : entry)) },
  ])
    assert.equal(matchesBatch(batch, { ...receipt, requests: [one, { ...two, ...change }] }), false);
  const back: ApprovalBatch = { ...batch, action: "return" };
  assert.ok(matchesBatch(back, completed(back)));
  assert.equal(matchesBatch(back, receipt), false);
});

test("批量意见按服务端去首尾空白，核对保留正文和字节序标记，退回不接受纯空白", () => {
  for (const edge of ["\u0085", "\u001C", "\u001D", "\u001E", "\u001F", "\u3000", "\t\n"]) {
    const text = `虚构${edge}说明`;
    for (const action of ["approve", "return"] as const) {
      const source = { ...batch, action, note: `${edge}\uFEFF${text}${edge}` };
      assert.ok(matchesBatch(source, completed(source, `\uFEFF${text}`)));
      assert.equal(matchesBatch(source, completed(source, text)), false);
      assert.equal(matchesBatch(source, completed(source, "\uFEFF虚构说明")), false);
    }
    assert.equal(validBatchNote("return", `${edge}\uFEFF${edge}`), false);
    assert.equal(validBatchNote("return", edge), false);
    assert.equal(validBatchNote("approve", edge + "字".repeat(1000)), false);
  }
  assert.ok(matchesBatch({ ...batch, note: "\u0085" }, completed(batch, "")));
});

test("保留单笔历史中仅有字节序标记的退回意见，重送仍能预审，新退回仍拦截", () => {
  const back = completed({ ...batch, action: "return" }, "\uFEFF").requests[0];
  assert.ok(back.history);
  const retry = { ...back.history[0], action: "resubmit", version: 3 } as const;
  const current = { ...a, version: 3, history: [...back.history, retry] };
  assert.ok(pendingApproval(current, stationId));
  assert.equal(validBatchNote("return", "\uFEFF"), false);
  assert.equal(displayApprovalNote("\uFEFF"), "原记录仅含不可见字符");
  assert.equal(displayApprovalNote("\uFEFF虚构原因"), "\uFEFF虚构原因");
  assert.equal(displayApprovalNote(""), "未填写意见");
  const changed = current.history.map((e) => (e.version === 2 ? { ...e, note: "\u0085" } : e));
  assert.equal(pendingApproval({ ...current, history: changed }, stationId), false);
});

test("旧申请没有项目部和方案说明时沿用原始内容，工单持有派发时项目部，调期后可回查", () => {
  const old = {
    ...a,
    description: undefined,
    project: undefined,
    history: a.history?.map((entry) => ({ ...entry, project: undefined, description: undefined })),
  };
  assert.ok(pendingApproval(old, stationId));
  const row = completed({ ...batch, requests: [old] }).requests[0];
  const task = issued(row);
  assert.ok(matchesIssuedTask(row, task));
  const after = { ...dates, endDate: "2029-02-10" };
  const move = { role: "operator", action: "reschedule", note: "虚构调期", at, before: dates, after } as const;
  const moved = { ...task, ...after, version: 2, history: [...task.history, move] };
  assert.ok(matchesIssuedTask(row, moved));
  assert.equal(
    matchesIssuedTask(row, {
      ...moved,
      history: [...task.history, { ...move, before: { ...dates, startDate: "2028-12-31" } }],
    }),
    false,
  );
  for (const change of [
    { id: "other" },
    { stationId: "S2" },
    { approvalRequestId: "other" },
    { planVersion: 2 },
    { project: "其他" },
    { history: task.history.map((event) => ({ ...event, approvalRequestId: "other" })) },
    { items: [plan.items[0]] },
  ])
    assert.equal(matchesIssuedTask(row, { ...task, ...change }), false);
});

const run = (mode: "submit" | "check", source = batch) =>
  reviewApprovalBatch(new AbortController().signal, "reviewer", production, source, mode);

test("重复申请、错站、过期及详情错号不写入，初次 409 要求重新核对", async (t) => {
  let posts = 0;
  let swap = true;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts++;
      return Response.json({ error: "第 2 项，预审申请已变更" }, { status: 409 });
    }
    return Response.json(url.endsWith(a.id) && !swap ? a : b);
  });
  for (const requests of [[], [a, a], [a, { ...b, stationId: "S2" }], [{ ...a, version: 3 }], [a, b]]) {
    assert.equal((await run("submit", { ...batch, requests })).kind, "conflict");
  }
  assert.equal(posts, 0);
  swap = false;
  const result = await run("submit");
  assert.ok(result.kind === "conflict" && result.message.includes("第 2 项"));
  assert.equal(posts, 1);
});

test("丢回包后按原号只读恢复，错回执和错关联不报成功", async (t) => {
  const calls: { url: string; method?: string; body?: BodyInit | null }[] = [];
  let posted = false;
  let fault = "missing";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method, body: init.body });
    if (init.method === "POST") {
      posted = true;
      throw new TypeError();
    }
    if (url.endsWith(`/requests/review/${batch.requestId}`)) {
      if (fault === "missing") return Response.json({ error: "虚构未查到" }, { status: 404 });
      if (fault === "wrong") return Response.json({ ...receipt, requestId: "other" });
      return Response.json(receipt);
    }
    const records = posted ? receipt.requests : batch.requests;
    const row = records.find((r) => url.endsWith(r.id));
    assert.ok(row);
    if (url.includes("/tasks/")) {
      const task = issued(row);
      return Response.json(fault === "task" ? { ...task, approvalRequestId: "other" } : task);
    }
    return Response.json(row);
  });
  assert.equal((await run("submit")).kind, "unknown");
  for (fault of ["missing", "wrong", "task"]) assert.equal((await run("check")).kind, "unknown");
  fault = "ok";
  assert.deepEqual(await run("check"), { kind: "saved", receipt });
  const writes = calls.filter((call) => call.method === "POST");
  assert.equal(writes.length, 1);
  assert.ok(writes[0].url.endsWith("/production/requests/review"));
  assert.deepEqual(JSON.parse(String(writes[0].body)), {
    requestId: batch.requestId,
    action: batch.action,
    note: batch.note,
    items: batch.requests.map(({ id, version }) => ({ id, version })),
  });
  assert.equal(calls.filter((call) => call.url.endsWith(`/requests/review/${batch.requestId}`)).length, 4);
});
