import {
  type Attempt,
  type Batch,
  type Choices,
  type DispatchSite,
  dispatchProjects,
  matchesReply,
  prepareBatch,
  previewDispatch,
  resolveDispatch,
} from "../src/app/dashboard/production/cross-dispatch";
import type { ProductionTask } from "../src/app/dashboard/production/production";
import assert from "node:assert/strict";
import test from "node:test";

function site(index: number, projectId = "project-a"): DispatchSite {
  const stationId = `station-${index}`;
  return {
    stationId,
    projectId,
    project: "虚构项目部",
    name: `虚构站${index}`,
    plans: [
      {
        stationId,
        id: `plan-${index}`,
        version: index,
        name: "虚构月度核对",
        title: "核对虚构台账",
        description: "仅供演练",
        category: "台账",
        cycle: "逐月",
        months: [11, 12],
        items: [{ id: "check", label: "核对结果", type: "choice", options: ["通过", "需复查"] }],
      },
    ],
  };
}

const a = site(1);
const b = site(2);
const c = site(3, "project-b");
const scope = [a, b, c].map((s) => ({ id: s.stationId, name: s.name, capacityMW: 1 }));
const project = { id: a.projectId, name: a.project, sites: [a, b] };
const first = { startDate: "2028-12-30", endDate: "2029-01-02", planId: a.plans[0].id };
const second = { startDate: "2028-11-12", endDate: "2028-11-12", planId: b.plans[0].id };
const choices: Choices = new Map([
  [b.stationId, second],
  [a.stationId, first],
]);
const snapshot = "a".repeat(64);
const requestId = "fictional-request-1";

function selected(): Batch {
  const batch = prepareBatch(project, choices);
  assert.ok(batch);
  return batch;
}

function attempt(): Attempt {
  return { ...selected(), snapshot, requestId };
}

function response(preview = false) {
  const tasks = selected().entries.map(
    ({ item, plan, site }, index): ProductionTask => ({
      ...item,
      project: site.project,
      planName: plan.name,
      title: plan.title,
      description: plan.description,
      cycle: plan.cycle,
      category: plan.category,
      items: structuredClone(plan.items),
      id: preview ? `preview-${index + 1}` : `prod-${String(index + 1).repeat(32)}`,
      version: preview ? 0 : 1,
      status: "assigned",
      result: "",
      itemResults: {},
      history: preview
        ? []
        : [
            {
              action: "assign",
              role: "operator",
              note: plan.name,
              at: "2028-11-01T09:00:00+08:00",
              project: site.project,
              description: plan.description,
              planVersion: item.planVersion,
            },
          ],
    }),
  );
  return { projectId: project.id, snapshot, preview, ...(!preview && { requestId }), tasks };
}

test("相同项目部名称按编号分组，拒绝未授权站、重复站、异站方案和旧版缺项", () => {
  assert.deepEqual(dispatchProjects([], scope), []);
  assert.deepEqual(
    dispatchProjects([a, c, b], scope)?.map((p) => p.sites),
    [[a, b], [c]],
  );
  for (const rows of [
    [site(4)],
    [a, a],
    [{ ...a, plans: b.plans }],
    [a, { ...b, project: "别的虚构项目部" }],
    [{ ...a, plans: a.plans.concat(a.plans) }],
    [{ ...a, plans: [{ ...a.plans[0], version: 0 }] }],
  ])
    assert.equal(dispatchProjects(rows, scope), undefined);
});

test("仅提交当前项目勾选项，顺序按站点目录，保留各自方案版本和跨年日期", () => {
  assert.deepEqual(
    selected().entries.map((e) => e.item),
    [
      { ...first, stationId: a.stationId, planVersion: 1 },
      { ...second, stationId: b.stationId, planVersion: 2 },
    ],
  );
  const one = new Map(choices);
  one.delete(a.stationId);
  assert.deepEqual(
    prepareBatch(project, one)?.entries.map((e) => e.site.stationId),
    [b.stationId],
  );
  assert.equal(prepareBatch(project, new Map()), undefined);
  assert.equal(prepareBatch(project, one.set(c.stationId, first)), undefined);
  for (const replacement of [
    { planId: "" },
    { planId: first.planId },
    { startDate: "2028-11-31" },
    { startDate: "2028-10-01" },
    { endDate: "2028-11-01" },
  ])
    assert.equal(prepareBatch(project, new Map(choices).set(b.stationId, { ...second, ...replacement })), undefined);
  const sites = Array.from({ length: 21 }, (_, i) => site(i + 1));
  const many: Choices = new Map(sites.map((s) => [s.stationId, { ...first, planId: s.plans[0].id }]));
  assert.equal(prepareBatch({ ...project, sites }, many), undefined);
  many.delete(sites[0].stationId);
  assert.equal(prepareBatch({ ...project, sites }, many)?.entries.length, 20);
});

test("预览不带请求号和摘要，校验顺序、项目、预览编号、版本、空历史及完整执行内容", async (t) => {
  const draft = response(true);
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json(draft);
  });
  assert.deepEqual(await previewDispatch(selected(), new AbortController().signal), { ...selected(), snapshot });
  assert.deepEqual(bodies, [{ preview: true, projectId: project.id, items: selected().entries.map((e) => e.item) }]);
  const [one, two] = draft.tasks;
  for (const bad of [
    { snapshot: "invalid" },
    { projectId: c.projectId },
    { requestId },
    { preview: false },
    { tasks: [two, one] },
    ...[
      { id: "preview-2" },
      { version: 1 },
      { history: response().tasks[0].history },
      { items: [] },
      { planVersion: 8 },
      { endDate: "2029-01-01" },
    ].map((patch) => ({ tasks: [{ ...one, ...patch }, two] })),
  ])
    assert.equal(matchesReply(selected(), { ...draft, ...bad }), false);
  two.items[0].label = "虚构改动";
  await assert.rejects(previewDispatch(selected(), new AbortController().signal), /预览与所选/);
});

test("整批核回执，拒绝异站、缺单、重复工单、错号及不相符的下达历史", () => {
  const reply = response();
  const [one, two] = reply.tasks;
  assert.ok(matchesReply(attempt(), reply));
  for (const bad of [
    { snapshot: "b".repeat(64) },
    { requestId: "other" },
    { projectId: c.projectId },
    { preview: true },
    { tasks: [one] },
    { tasks: [two, one] },
    ...[
      { stationId: c.stationId },
      { id: two.id },
      { id: "preview-1" },
      { version: 2 },
      { result: "虚构填报" },
      { history: [] },
      { planName: "虚构改名" },
      { project: "虚构其他部" },
      { description: "" },
      { approvalRequestId: "other" },
      { photosUnavailable: true },
      { history: [{ ...one.history[0], photos: [] }] },
      { history: [{ ...one.history[0], itemResults: {} }] },
      { history: [{ ...one.history[0], before: { startDate: one.startDate, endDate: one.endDate } }] },
      { history: [{ ...one.history[0], role: "reviewer" as const }] },
      { history: [{ ...one.history[0], note: "其他" }] },
    ].map((patch) => ({ tasks: [{ ...one, ...patch }, two] })),
  ])
    assert.equal(matchesReply(attempt(), { ...reply, ...bad }), false);
});

test("下达事件夹带提交照片时只读核对不报成功，后续提交的原图状态不影响原批次", async (t) => {
  const reply = response();
  const [one, two] = reply.tasks;
  const photos = [{ id: "c".repeat(32), name: "虚构图.jpg", mime: "image/jpeg", size: 257, sha256: "a".repeat(64) }];
  const wrong = { ...one, history: [{ ...one.history[0], photos }] };
  const submitted = {
    ...one,
    version: 2,
    status: "submitted",
    result: "虚构提交",
    photosUnavailable: true,
    history: [...one.history, { role: "operator", action: "submit", note: "虚构提交", at: one.history[0].at, photos }],
  };
  let fault = "receipt";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "GET");
    if (url.endsWith(requestId)) return Response.json(fault === "receipt" ? { ...reply, tasks: [wrong, two] } : reply);
    if (!url.endsWith(one.id)) return Response.json(two);
    return Response.json(fault === "current" ? wrong : submitted);
  });
  for (fault of ["receipt", "current", "later"]) {
    const value = await resolveDispatch(attempt(), "lookup", new AbortController().signal);
    assert.equal(value.state, fault === "later" ? "verified" : "unknown");
  }
});

test("首次明确拒绝可回到编辑，超时、查询不到和重试冲突均保留原请求", async (t) => {
  const writes: unknown[] = [];
  let status = 409;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "POST") writes.push(JSON.parse(String(init.body)));
    return Response.json({ error: "虚构服务提示" }, { status });
  });
  const run = (action: "confirm" | "lookup" | "retry") =>
    resolveDispatch(attempt(), action, new AbortController().signal);
  for (status of [400, 403, 404, 409]) assert.equal((await run("confirm")).state, "rejected");
  for (status of [408, 500]) assert.equal((await run("confirm")).state, "unknown");
  status = 404;
  assert.equal((await run("lookup")).state, "unknown");
  status = 409;
  assert.equal((await run("retry")).state, "unknown");
  assert.equal(writes.length, 7);
  for (const write of writes)
    assert.deepEqual(write, {
      preview: false,
      projectId: project.id,
      snapshot,
      requestId,
      items: selected().entries.map((e) => e.item),
    });
});

test("丢回包后只读核实原请求和逐站工单，错单或缺站不报成功，改期能核回下达日", async (t) => {
  const reply = response();
  const [one, two] = reply.tasks;
  const after = { startDate: "2028-12-30", endDate: "2029-01-03" };
  const current: ProductionTask = {
    ...one,
    ...after,
    version: 2,
    history: [
      ...one.history,
      {
        action: "reschedule",
        role: "operator",
        note: "虚构改期",
        at: "2028-11-02T09:00:00+08:00",
        before: { startDate: one.startDate, endDate: one.endDate },
        after,
      },
    ],
  };
  const paths: string[] = [];
  let fault = "missing";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    paths.push(`${init.method} ${path}`);
    if (init.method === "POST") throw new TypeError();
    if (path.endsWith(`/dispatch/${requestId}`)) return Response.json(reply);
    if (path.endsWith(one.id)) return Response.json(current);
    if (fault === "missing") return Response.json({ error: "虚构缺单" }, { status: 404 });
    return Response.json(fault === "wrong" ? { ...two, id: one.id } : two);
  });
  const signal = new AbortController().signal;
  assert.equal((await resolveDispatch(attempt(), "confirm", signal)).state, "unknown");
  for (fault of ["missing", "wrong"])
    assert.equal((await resolveDispatch(attempt(), "lookup", signal)).state, "unknown");
  fault = "";
  assert.deepEqual(await resolveDispatch(attempt(), "lookup", signal), { state: "verified", tasks: [current, two] });
  assert.equal(paths.filter((p) => p.startsWith("POST")).length, 1);
  assert.deepEqual(paths.slice(-3), [
    `GET /api/production/dispatch/${requestId}`,
    `GET /api/stations/${one.stationId}/production/tasks/${one.id}`,
    `GET /api/stations/${two.stationId}/production/tasks/${two.id}`,
  ]);
});
