import {
  canCreateAndSubmit,
  matchesLocation,
  matchesReceipt,
  prepareSubmission,
  type SubmitAction,
  sendWithPlan,
} from "../src/app/dashboard/production/new-plan-approval";
import type { ApprovalRequest } from "../src/app/dashboard/production/preapproval";
import type { Production } from "../src/app/dashboard/production/production";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "S1";
const project = "虚构资料部";
const dates = { startDate: "2028-12-30", endDate: "2029-01-02" };
const input = prepareSubmission(
  project,
  {
    name: " 虚构计划 ",
    title: " 虚构资料整理 ",
    category: " 演示 ",
    cycle: " 逐月 ",
    description: " 虚构说明 ",
    months: [12, 1],
    items: [
      { id: "record", label: "记录", type: "text" },
      { id: "qty", label: "份数", type: "integer", min: 1, max: 5 },
      { id: "kind", label: "类型", type: "choice", options: ["甲", "乙"] },
    ],
  },
  dates,
  " 虚构申请 ",
);
const plan = { ...input.plan, id: "demo-plan", stationId, version: 1 };
const initial = {
  ...dates,
  project,
  planId: plan.id,
  planName: plan.name,
  planVersion: 1,
  title: plan.title,
  category: plan.category,
  cycle: plan.cycle,
  description: plan.description,
  items: plan.items,
  version: 1,
  note: input.note,
  status: "pending",
  taskId: null,
} as const;
const at = "2028-12-30T00:00:00+08:00";
const first = { ...initial, role: "operator", action: "submit", createdPlan: true, at } as const;
const request: ApprovalRequest = {
  ...initial,
  stationId,
  id: "demo-request",
  requestId: input.requestId,
  history: [first],
};
const receipt = { plan, request };
const overview: Production = { stationId, newPlanApproval: true, plans: [plan], tasks: [] };

test("新建送审时消除粘贴的首尾分隔符，保留中间文字并与首版历史相符", () => {
  const value = (s: string) => `\u0085\uFEFF${s}\u001F`;
  const copy = prepareSubmission(
    project,
    {
      ...input.plan,
      name: value(plan.name),
      title: value(plan.title),
      description: value(plan.description ?? ""),
      cycle: value(plan.cycle),
      category: value(plan.category),
    },
    dates,
    value(input.note),
  );
  assert.ok(matchesReceipt(stationId, { ...copy, requestId: input.requestId }, receipt));
});

test("新方案送审需要本站档案、完整目录、预审和明确能力，允许空目录起步", () => {
  assert.ok(canCreateAndSubmit("operator", stationId, project, overview, [request]));
  assert.ok(canCreateAndSubmit("operator", stationId, project, { ...overview, plans: [] }, []));
  for (const role of ["manager", "reviewer"] as const) {
    assert.equal(canCreateAndSubmit(role, stationId, project, overview, []), false);
  }
  for (const data of [
    { ...overview, newPlanApproval: undefined },
    { ...overview, newPlanApproval: false },
    { ...overview, stationId: "S2" },
    { ...overview, plans: [plan, plan] },
    { ...overview, plans: [{ ...plan, version: undefined }] },
    { ...overview, plans: [{ ...plan, stationId: "S2" }] },
    { ...overview, plans: [{ ...plan, items: [] }] },
  ]) {
    assert.equal(canCreateAndSubmit("operator", stationId, project, data, []), false);
  }
  assert.equal(canCreateAndSubmit("operator", stationId, project, overview), false);
  assert.equal(canCreateAndSubmit("operator", stationId, " ", overview, []), false);
  assert.equal(canCreateAndSubmit("operator", stationId, project, overview, [{ ...request, stationId: "S2" }]), false);
});

test("按规范化后的首版和首次提请核实，不能用同名方案或同名任务替代", () => {
  assert.equal(input.plan.name, "虚构计划");
  assert.equal(input.note, "虚构申请");
  assert.deepEqual(input.plan.months, [1, 12]);
  assert.ok(matchesReceipt(stationId, input, receipt));
  assert.equal(matchesReceipt("S2", input, receipt), false);
  assert.equal(matchesReceipt(stationId, input, null), false);
  for (const change of [
    { stationId: "S2" },
    { id: "other" },
    { version: 2 },
    { title: "其他" },
    { name: "其他" },
    { description: "" },
    { cycle: "逐年" },
    { category: "" },
    { months: [12] },
    { items: [...plan.items].reverse() },
    { items: plan.items.map((row) => (row.type === "integer" ? { ...row, min: 0 } : row)) },
    { items: plan.items.map((row) => (row.type === "choice" ? { ...row, options: ["乙", "甲"] } : row)) },
  ]) {
    assert.equal(matchesReceipt(stationId, input, { plan: { ...plan, ...change }, request }), false);
  }
  for (const change of [
    { stationId: "S2" },
    { requestId: "other" },
    { id: "" },
    { history: undefined },
    { version: 2 },
    { taskId: "other" },
    { items: [] },
    { startDate: dates.endDate },
    { note: "其他" },
    { planId: "other" },
  ]) {
    assert.equal(matchesReceipt(stationId, input, { plan, request: { ...request, ...change } }), false);
  }
  for (const change of [
    { createdPlan: false },
    { planId: "other" },
    { planVersion: 2 },
    { project: "其他" },
    { at: "" },
    { items: [] },
    { endDate: dates.startDate },
    { note: "其他" },
    { description: "" },
  ]) {
    assert.equal(
      matchesReceipt(stationId, input, { plan, request: { ...request, history: [{ ...first, ...change }] } }),
      false,
    );
  }
});

function approvedAfterReturn(): ApprovalRequest {
  const returned = {
    ...initial,
    at,
    role: "reviewer",
    action: "return",
    status: "returned",
    version: 2,
    note: "虚构退回",
  } as const;
  const changed = {
    ...initial,
    version: 3,
    planId: "other",
    planName: "另一个虚构方案",
    planVersion: 2,
    note: "虚构重送",
    endDate: "2029-01-03",
  } as const;
  const again = { ...changed, role: "operator", action: "resubmit", at } as const;
  const result = { ...changed, status: "approved", taskId: "demo-task", version: 4 } as const;
  const approved = {
    ...result,
    at,
    role: "reviewer",
    action: "approve",
    note: "",
  } as const;
  return { ...request, ...result, history: [first, returned, again, approved] };
}

test("同号重试可返回换方案重送后的审批现态，仍要求首次快照与原方案对应", () => {
  const current = approvedAfterReturn();
  assert.ok(matchesReceipt(stationId, input, { plan, request: current }));
  for (const change of [
    { taskId: null },
    { planId: plan.id },
    { note: first.note },
    { history: current.history?.slice(1) },
    { history: current.history?.map((event, i) => (i === 0 ? { ...event, planId: current.planId } : event)) },
    { history: current.history?.map((event, i) => (i === 2 ? { ...event, endDate: dates.endDate } : event)) },
  ]) {
    assert.equal(matchesReceipt(stationId, input, { plan, request: { ...current, ...change } }), false);
  }
});

function send(action: SubmitAction) {
  return sendWithPlan(new AbortController().signal, "operator", stationId, input, action);
}

test("首次明确拒绝可改稿，丢回执后继续按同号同内容重试，不拆成两笔写入", async (t) => {
  const calls: { method?: string; url: string; body?: BodyInit | null }[] = [];
  let status: number;
  const current = approvedAfterReturn();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ method: init.method, url, body: init.body });
    if (init.method === "GET") return Response.json(current);
    if (status === 0) throw new TypeError();
    if (status === 200) return Response.json(receipt);
    return Response.json({ error: "虚构错误" }, { status });
  });
  for (status of [400, 403, 409]) assert.equal((await send("submit")).kind, "rejected");
  for (status of [0, 408, 503]) assert.equal((await send("submit")).kind, "uncertain");
  for (status of [409, 503]) assert.equal((await send("retry")).kind, "uncertain");
  status = 200;
  assert.deepEqual(await send("retry"), { kind: "saved", request: current });
  assert.equal(calls.length, 10);
  for (const call of calls.slice(0, -1)) {
    assert.equal(call.method, "POST");
    assert.ok(call.url.endsWith("/production/requests/with-plan"));
    assert.equal(call.body, JSON.stringify(input));
  }
  assert.ok(calls.at(-1)?.url.endsWith(`/production/requests/${request.id}`));
});

test("错号或缺少唯一申请时留待核对，只读恢复读取原始版本", async (t) => {
  const calls: string[] = [];
  const current = approvedAfterReturn();
  let rows: ApprovalRequest[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(init.method ?? "GET");
    if (init.method === "POST") return Response.json(receipt);
    if (url.endsWith("/requests")) return Response.json(rows);
    if (url.endsWith(`/plans/${plan.id}/history`))
      return Response.json([
        { version: 1, plan },
        { version: 2, plan: { ...plan, version: 2 } },
      ]);
    return Response.json(rows.length ? current : { ...request, id: "other" });
  });
  assert.equal((await send("submit")).kind, "uncertain");
  assert.deepEqual(calls.splice(0), ["POST", "GET"]);
  for (rows of [[], [{ ...current, stationId: "S2" }], [current, current]])
    assert.equal((await send("check")).kind, "uncertain");
  rows = [current];
  assert.deepEqual(await send("check"), { kind: "saved", request: current });
  assert.deepEqual(calls, Array(6).fill("GET"));
});

test("同名申请号被调换时只读核对仍查单条详情，不会把另一张已通过申请当成原单", async (t) => {
  const peer = { ...approvedAfterReturn(), id: "demo-peer", requestId: "peer-request" };
  const swapped = [
    { ...request, id: peer.id },
    { ...peer, id: request.id },
  ];
  const paths: string[] = [];
  let rows = swapped;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "GET");
    paths.push(url);
    if (url.endsWith("/requests")) return Response.json(rows);
    if (url.endsWith(`/plans/${plan.id}/history`)) return Response.json([{ version: 1, plan }]);
    if (url.endsWith(`/requests/${peer.id}`)) return Response.json(peer);
    return Response.json(approvedAfterReturn());
  });
  assert.equal((await send("check")).kind, "uncertain");
  assert.ok(paths.at(-1)?.endsWith(`/requests/${peer.id}`));
  assert.ok(!matchesLocation(swapped, request));
  assert.ok(!matchesLocation([request, { ...peer, id: request.id }], request));
  assert.ok(!matchesLocation([request, { ...peer, requestId: request.requestId }], request));
  assert.ok(!matchesLocation([request], approvedAfterReturn()));
  assert.ok(!matchesLocation([{ ...request, stationId: "S2" }], request));
  rows = [request, peer];
  assert.ok(matchesLocation([peer, approvedAfterReturn()], request));
  assert.deepEqual(await send("check"), { kind: "saved", request: approvedAfterReturn() });
  assert.ok(paths.at(-1)?.endsWith(`/requests/${request.id}`));
});
