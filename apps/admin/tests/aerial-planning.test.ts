import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { type Edit, initialDraft, prepare, save } from "../src/app/dashboard/devices/_aerial/actions";
import { calendarDay } from "../src/app/dashboard/devices/_aerial/order";
import {
  bindingVersion,
  checkChange,
  draftFor,
  moveDevice,
  prepareChange,
  saveChange,
} from "../src/app/dashboard/devices/_aerial/plan-changes";
import { PlanTables } from "../src/app/dashboard/devices/_aerial/planner";
import {
  dueOn,
  type Plan,
  type Planning,
  revisionHistory,
  scheduleValid,
  type Template,
  validPlanning,
} from "../src/app/dashboard/devices/_aerial/planning";
import {
  type Equipment,
  nextDevice,
  type Overview,
  type PlannedTask,
  type Task,
  validHistory,
  validOverview,
} from "../src/app/dashboard/devices/_aerial/records";
import { Records } from "../src/app/dashboard/devices/_aerial/workbench";
import assert from "node:assert/strict";
import test from "node:test";

const operator = { stationId: "S1", role: "operator" } as const;
const common = {
  ...operator,
  simulation: true,
  version: 1,
  sequence: 0,
  action: "register",
  at: "2028-02-27T08:00:00+08:00",
  actorId: null,
  messageId: null,
} as const;
const date = "2028-02-29";
const nest: Equipment = {
  ...common,
  id: "1".repeat(32),
  kind: "nest",
  code: "N1",
  name: "虚构机巢",
  nestId: null,
  status: "unknown",
  online: null,
  signal: null,
  battery: null,
  activeAlerts: [],
};
const drone: Equipment = {
  ...nest,
  id: "2".repeat(32),
  kind: "drone",
  code: "D1",
  name: "虚构无人机",
  nestId: nest.id,
};
const data: Overview = {
  stationId: "S1",
  simulation: true,
  lowBatteryThreshold: 20,
  nests: [nest],
  drones: [drone],
  tasks: [],
  alerts: [],
};
const devices = [3, 1].map((i) => ({ id: `S1-D${i}`, name: `虚构设备${i}`, type: "虚构类型", model: `DEMO-${i}` }));
const deviceIds = devices.map((d) => d.id);
const template: Template = {
  ...common,
  id: "3".repeat(32),
  kind: "template",
  name: "虚构次序",
  code: "R1",
  devices,
  deviceIds,
};
const origin = {
  ...common,
  nestId: nest.id,
  droneId: drone.id,
  templateId: template.id,
  templateVersion: 1,
  templateName: template.name,
  devices,
  deviceIds,
};
const plan: Plan = {
  ...origin,
  id: "4".repeat(32),
  kind: "plan",
  code: "P1",
  name: "虚构周期计划",
  enabled: true,
  bindingVersion: 1,
  schedule: "interval",
  startDate: "2028-02-27",
  endDate: "2028-03-04",
  intervalDays: 2,
};
const due = { planId: plan.id, planVersion: 1, date, taskId: null, status: "ready", reason: null } as const;
const list: Planning = {
  stationId: "S1",
  simulation: true,
  date,
  devices,
  templates: [template],
  plans: [plan],
  due: [due],
};
const task: PlannedTask = {
  ...origin,
  id: "5".repeat(32),
  kind: "task",
  code: "T1",
  name: "虚构当期任务",
  planId: plan.id,
  planVersion: 1,
  plannedDate: date,
  status: "registered",
  progress: 0,
  visitedDeviceIds: [],
  arrivedDeviceId: null,
  note: null,
  reviewNote: null,
};
const first: PlannedTask = {
  ...task,
  version: 2,
  sequence: 1,
  action: "receipt",
  status: "inProgress",
  progress: 49,
  arrivedDeviceId: deviceIds[0],
  visitedDeviceIds: deviceIds.slice(0, 1),
  messageId: "A1",
  note: "虚构首条",
};
const second: PlannedTask = {
  ...first,
  version: 3,
  sequence: 2,
  progress: 99,
  arrivedDeviceId: deviceIds[1],
  visitedDeviceIds: deviceIds,
  messageId: "A2",
  note: "虚构次条",
};
const done: PlannedTask = {
  ...second,
  status: "completed",
  arrivedDeviceId: null,
  progress: 100,
  sequence: 3,
  version: 4,
  messageId: "A3",
  note: "虚构完成",
};
const registered = { ...due, status: "registered" as const, taskId: task.id };
const issued = (row: Task) => ({ ...data, tasks: [row] });
const signal = new AbortController().signal;
const generate: Edit = { action: "register", kind: "task", occurrence: { plan, list } };
const fields = { ...initialDraft(generate), code: "t1", name: task.name };

test("真实日期、闰日、首尾边界、单次及周期步长按选定日核对", () => {
  assert.ok(calendarDay(date));
  for (const day of ["2027-02-29", "0000-01-01", "2028-02-30", "2028-2-1"]) assert.equal(calendarDay(day), false);
  for (const day of [date, plan.startDate, plan.endDate, "2028-03-02"]) assert.ok(dueOn(plan, day));
  for (const day of ["2028-02-26", "2028-02-28", "2028-03-01", "2028-03-05"]) assert.ok(!dueOn(plan, day));
  const once = { ...plan, schedule: "once" as const, startDate: date, endDate: date, intervalDays: null };
  assert.ok(scheduleValid(once) && dueOn(once, date) && !dueOn(once, "2028-03-01"));
  for (const intervalDays of [null, 0, 1.5, 366]) assert.ok(!scheduleValid({ ...plan, intervalDays }));
  assert.ok(!scheduleValid({ ...once, intervalDays: 1 }));
  assert.ok(!dueOn({ ...plan, enabled: false }, date));
});

test("选择设备并换序后按顺序提交，禁止重复、越站、越权、改编码及超限", () => {
  const change = { kind: "template" as const, row: template };
  const draft = { ...draftFor(change, date), code: "NEW", deviceIds: moveDevice(deviceIds, 1, -1) };
  const req = prepareChange(operator, data, list, change, draft);
  assert.deepEqual(req.body, { version: 1, name: template.name, deviceIds: ["S1-D1", "S1-D3"] });
  assert.deepEqual(req.expected.devices, [devices[1], devices[0]]);
  assert.deepEqual(moveDevice(draft.deviceIds, 0, 1), deviceIds);
  assert.deepEqual(moveDevice(deviceIds, 0, -1), deviceIds);
  for (const ids of [[], ["S2-D1"], ["S1-D1", "S1-D1"], Array.from({ length: 100 }, (_, i) => `S1-D${i + 1}`)])
    assert.throws(() => prepareChange(operator, data, list, change, { ...draft, deviceIds: ids }));
  for (const role of ["reviewer", "manager"] as const)
    assert.throws(() => prepareChange({ ...operator, role }, data, list, change, draft), /权限/);
  assert.throws(() => prepareChange({ ...operator, stationId: "S2" }, data, list, change, draft), /权限/);
});

test("模板改版后可仅停用旧计划，改版启用时使用新次序并核对无人机实际关联版本", () => {
  const revised: Template = {
    ...template,
    version: 2,
    action: "revise",
    deviceIds: deviceIds.slice(1),
    devices: devices.slice(1),
  };
  const stale: Planning = { ...list, templates: [revised], due: [{ ...due, status: "blocked", reason: "模板已变化" }] };
  const change = { kind: "plan" as const, row: plan };
  const draft = draftFor(change, date);
  const disable = prepareChange(operator, data, stale, { ...change, disable: true }, draft);
  assert.equal(disable.body.enabled, false);
  assert.equal(disable.body.templateVersion, 1);
  assert.deepEqual(disable.expected.deviceIds, deviceIds);
  const newer = prepareChange(operator, data, stale, change, { ...draft, schedule: "once", startDate: date });
  assert.equal(newer.body.templateVersion, 2);
  assert.equal(newer.body.endDate, date);
  assert.equal(newer.body.intervalDays, null);
  assert.deepEqual(newer.expected.deviceIds, [deviceIds[1]]);
  const reading: Equipment = {
    ...drone,
    version: 2,
    action: "telemetry",
    sequence: 1,
    online: true,
    battery: 89,
    signal: 80,
    messageId: "D-1",
    status: "online",
  };
  const updated = { ...data, drones: [reading] };
  assert.equal(bindingVersion(updated, drone.id, [drone, reading]), 1);
  assert.throws(() => prepareChange(operator, updated, list, change, draft), /版本未核实/);
  assert.equal(prepareChange(operator, updated, list, change, draft, [drone, reading]).expected.bindingVersion, 1);
  assert.ok(revisionHistory([template, revised], revised));
  assert.equal(revisionHistory([revised], revised), false);
});

test("到期状态必须与本站日期、版本和任务吻合，未到期及关联失效均不可登记", () => {
  const req = prepare(data, operator, generate, fields);
  assert.equal(req.path, `/stations/S1/aerial/plans/${plan.id}/tasks`);
  assert.deepEqual(req.body, { code: task.code, name: task.name, date, version: 1 });
  for (const patch of [
    { stationId: "S2" },
    { due: [] },
    { due: [due, due] },
    { due: [{ ...due, planVersion: 2 }] },
    { due: [registered] },
    { devices: [{ ...devices[0], id: "S2-D1" }] },
  ])
    assert.equal(validPlanning({ ...list, ...patch }, data, date), false);
  assert.equal(validPlanning(list, data, "2028-03-02"), false);
  const off = { ...list, date: "2028-03-01", due: [] };
  assert.throws(() => prepare(data, operator, { ...generate, occurrence: { plan, list: off } }, fields), /未到期/);
  const locked: Planning = { ...list, due: [{ ...due, status: "blocked", reason: "关联发生变化" }] };
  assert.throws(() => prepare(data, operator, { ...generate, occurrence: { plan, list: locked } }, fields), /关联发生/);
  const next: Plan = { ...plan, version: 2, action: "revise" };
  assert.ok(validPlanning({ ...list, plans: [next], due: [{ ...registered, planVersion: 2 }] }, issued(task), date));
  assert.ok(!validPlanning({ ...list, plans: [next], due: [{ ...due, planVersion: 2 }] }, issued(task), date));
});

test("到点只提交下一台，记录 49% 和 99% 后另行完成，终态保留原任务快照", () => {
  for (const [row, next] of [
    [task, first],
    [first, second],
  ] as const) {
    const edit: Edit = { action: "arrival", target: row };
    const req = prepare(issued(row), operator, edit, {
      ...initialDraft(edit),
      note: next.note ?? "",
      messageId: next.messageId ?? "",
    });
    assert.deepEqual(req.body, {
      messageId: next.messageId,
      version: row.version,
      sequence: next.sequence,
      deviceId: next.arrivedDeviceId,
      note: next.note,
    });
    assert.equal(req.expected.progress, next.progress);
    assert.deepEqual(req.expected.visitedDeviceIds, next.visitedDeviceIds);
    assert.equal(nextDevice(row)?.id, next.arrivedDeviceId);
    for (const status of ["inProgress", "completed"] as const)
      assert.throws(
        () =>
          prepare(
            issued(row),
            operator,
            { action: "receipt", target: row },
            { ...fields, status, messageId: "test-step", progress: "68", note: "虚构跳步" },
          ),
        /逐台/,
      );
  }
  const finish: Edit = { action: "receipt", target: second };
  const req = prepare(issued(second), operator, finish, { ...initialDraft(finish), note: "虚构完成" });
  assert.equal(req.body.progress, 100);
  assert.equal(req.body.sequence, 3);
  assert.equal(req.expected.arrivedDeviceId, null);
  assert.ok(validHistory([task, first, second, done], done, issued(done)));
  assert.ok(!validHistory([task, { ...first, templateVersion: 9 }, second, done], done, issued(done)));
  for (const row of [second, done])
    assert.throws(
      () =>
        prepare(
          issued(row),
          operator,
          { action: "arrival", target: row },
          { ...fields, messageId: "test-extra", note: "虚构越序" },
        ),
      /已全部到点/,
    );
  const fail: Edit = { action: "receipt", target: first };
  const failed = prepare(issued(first), operator, fail, { ...initialDraft(fail), note: "虚构失败" });
  assert.equal(failed.body.status, "failed");
  assert.equal(failed.body.progress, 49);
});

test("不完整计划字段、错序、跳步、错站和重复当期任务不作为旧任务放行", () => {
  for (const patch of [
    { planId: undefined },
    { devices: devices.slice(0, 1) },
    { visitedDeviceIds: [deviceIds[1]] },
    { arrivedDeviceId: null },
    { progress: 50 },
    { sequence: 2 },
    { planVersion: 0 },
    { stationId: "S2" },
  ])
    assert.ok(!validOverview(issued({ ...first, ...patch }), "S1"));
  assert.ok(!validOverview({ ...data, tasks: [first, { ...first, id: "a".repeat(32), code: "T2" }] }, "S1"));
});

test("当期任务和到点重放核对登记时版本，拒绝错误到点和历史错位", async (t) => {
  let reply: Task = task;
  let history = [task, first, second, done];
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(String(init.method));
    if (init.method === "POST") return Response.json(reply);
    return Response.json(url.endsWith("history") ? history : issued(done));
  });
  const req = prepare(data, operator, generate, fields);
  const issuedAgain = await save(req, signal);
  assert.deepEqual(issuedAgain.current, done);
  assert.deepEqual(issuedAgain.confirmed, task);
  const arrival: Edit = { action: "arrival", target: task };
  const cmd = prepare(issued(task), operator, arrival, { ...initialDraft(arrival), note: "虚构首条", messageId: "A1" });
  reply = first;
  assert.deepEqual((await save(cmd, signal)).confirmed, first);
  assert.deepEqual(calls, ["POST", "GET", "GET", "POST", "GET", "GET"]);
  reply = { ...first, arrivedDeviceId: deviceIds[1] };
  await assert.rejects(save(cmd, signal), /不匹配/);
  reply = first;
  history = [task, { ...first, planId: "6".repeat(32) }, second, done];
  await assert.rejects(save(cmd, signal), /历史/);
});

test("模板写后须重读，顺序、身份或版本错配只读核对，409 不重发", async (t) => {
  const change = { kind: "template" as const, row: template };
  const request = prepareChange(operator, data, list, change, { ...draftFor(change, date), deviceIds: [deviceIds[1]] });
  const fresh: Template = {
    ...template,
    version: 2,
    action: "revise",
    deviceIds: [deviceIds[1]],
    devices: [devices[1]],
  };
  let response = () => Response.json(fresh);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    calls.push(String(init.method));
    return init.method === "POST" ? response() : Response.json([fresh]);
  });
  assert.deepEqual(await saveChange(request, signal), fresh);
  for (const patch of [
    { id: drone.id },
    { actorId: "a".repeat(32) },
    { version: 3 },
    { devices, deviceIds },
    { stationId: "S2" },
  ]) {
    response = () => Response.json({ ...fresh, ...patch });
    await assert.rejects(saveChange(request, signal), /不符/);
  }
  response = () => Response.json({ error: "版本冲突" }, { status: 409 });
  await assert.rejects(saveChange(request, signal), /版本冲突/);
  assert.ok((await checkChange(request, signal)).confirmed);
  assert.deepEqual(calls.slice(-2), ["POST", "GET"]);
});

test("计划和任务按权限显示入口，区分空白、未到期、已有任务和原有手工任务", () => {
  const noop = () => undefined;
  const render = (source: Planning, operator: boolean, overview = data) =>
    renderToStaticMarkup(
      createElement(PlanTables, {
        operator,
        data: overview,
        list: source,
        showTask: noop,
        history: noop,
        edit: noop,
        issue: noop,
      }),
    );
  assert.match(render(list, true), /登记任务/);
  assert.doesNotMatch(render(list, false), /登记任务|改版|停用|登记计划/);
  assert.match(render({ ...list, plans: [], templates: [], due: [] }, true), /尚未登记模板/);
  assert.match(render({ ...list, due: [], date: "2028-02-28" }, true), /未到期/);
  const same = render({ ...list, due: [registered] }, false, issued(first));
  assert.match(same, /查看任务/);
  assert.doesNotMatch(same, /登记时的设备次序/);
  const revised: Planning = {
    ...list,
    plans: [{ ...plan, version: 3, action: "revise" }],
    due: [{ ...registered, planVersion: 3 }],
  };
  assert.ok(validPlanning(revised, issued(first), date));
  const changed = render(revised, false, issued(first));
  assert.match(changed, /当前计划 V3.*登记时计划 V1.*按任务登记时的设备次序核对/);
  assert.doesNotMatch(changed, /登记任务/);
  const rows = (row: Task) =>
    renderToStaticMarkup(
      createElement(Records, { kind: "task", role: "operator", data: issued(row), open: noop, edit: noop }),
    );
  assert.match(rows(first), /登记到点/);
  assert.match(rows(second), /结束任务/);
  assert.doesNotMatch(rows(done), /登记到点|填进度|报告失败/);
  const old: Task = {
    ...common,
    id: task.id,
    code: task.code,
    kind: "task",
    name: task.name,
    status: "registered",
    progress: 0,
    note: null,
    reviewNote: null,
    nestId: nest.id,
    droneId: drone.id,
  };
  assert.ok(validOverview(issued(old), "S1"));
  assert.match(rows(old), /填进度/);
});
