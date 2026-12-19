import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  associationChanged,
  checkResult,
  type Draft,
  type Edit,
  initialDraft,
  prepare,
  save,
} from "../src/app/dashboard/devices/_aerial/actions";
import {
  type Equipment,
  type Overview,
  type Task,
  validHistory,
  validOverview,
} from "../src/app/dashboard/devices/_aerial/records";
import { Records } from "../src/app/dashboard/devices/_aerial/workbench";
import { ApiError } from "../src/lib/api";
import assert from "node:assert/strict";
import test from "node:test";

const operator = { role: "operator", stationId: "S1" } as const;
const reviewer = { role: "reviewer", stationId: "S1" } as const;
const at = "2026-01-01T10:00:00+08:00";
const nest: Equipment = {
  ...operator,
  simulation: true,
  id: "1".repeat(32),
  name: "虚构甲巢",
  code: "N-1",
  kind: "nest",
  version: 1,
  sequence: 0,
  actorId: null,
  action: "register",
  messageId: null,
  at,
  nestId: null,
  status: "unknown",
  online: null,
  battery: null,
  signal: null,
  activeAlerts: [],
};
const other: Equipment = { ...nest, id: "2".repeat(32), code: "N-2", name: "虚构乙巢" };
const drone: Equipment = {
  ...nest,
  id: "3".repeat(32),
  name: "虚构无人机",
  code: "D-1",
  kind: "drone",
  nestId: nest.id,
};
const task: Task = {
  ...operator,
  simulation: true,
  id: "4".repeat(32),
  kind: "task",
  name: "虚构任务",
  code: "T-1",
  version: 1,
  sequence: 0,
  actorId: null,
  action: "register",
  messageId: null,
  at,
  nestId: nest.id,
  droneId: drone.id,
  status: "registered",
  progress: 0,
  note: null,
  reviewNote: null,
};
const data: Overview = {
  stationId: "S1",
  simulation: true,
  lowBatteryThreshold: 20,
  nests: [nest, other],
  drones: [drone],
  tasks: [task],
  alerts: [],
};
const low: Equipment = {
  ...drone,
  version: 2,
  sequence: 1,
  action: "telemetry",
  messageId: "Sample-1",
  online: true,
  battery: 20,
  signal: 90,
  status: "lowBattery",
  activeAlerts: ["lowBattery"],
};
const offline: Equipment = {
  ...low,
  version: 3,
  sequence: 2,
  messageId: "Sample-2",
  online: false,
  battery: null,
  signal: null,
  status: "offline",
  activeAlerts: ["lowBattery", "offline"],
};
const recovered: Equipment = {
  ...low,
  version: 4,
  sequence: 3,
  messageId: "Sample-3",
  battery: 21,
  status: "online",
  activeAlerts: [],
};
const live: Task = {
  ...task,
  status: "inProgress",
  progress: 35,
  sequence: 1,
  version: 2,
  messageId: "task-1",
  note: "虚构进度",
  action: "receipt",
};
const done: Task = {
  ...live,
  status: "completed",
  progress: 100,
  sequence: 2,
  version: 3,
  messageId: "task-2",
  note: "虚构完成",
};
const reviewed: Task = {
  ...done,
  role: "reviewer",
  action: "review",
  reviewNote: "虚构复核",
  version: 4,
  messageId: null,
};
const alarm: Overview["alerts"][number] = {
  id: `${drone.id}:lowBattery:2`,
  stationId: "S1",
  simulation: true,
  kind: "drone",
  targetId: drone.id,
  type: "lowBattery",
  status: "active",
  openedVersion: 2,
  openedAt: at,
  recoveredVersion: null,
  recoveredAt: null,
};
const lost = { ...alarm, id: `${drone.id}:offline:3`, type: "offline" as const, openedVersion: 3 };
const both = { ...data, drones: [offline], alerts: [alarm, lost] };
const latest: Overview = {
  ...data,
  drones: [recovered],
  alerts: both.alerts.map((a) => ({ ...a, status: "recovered", recoveredVersion: 4, recoveredAt: at })),
};
const post = (edit: Edit, fields: Partial<Draft>, source = data) =>
  prepare(source, operator, edit, { ...initialDraft(edit), ...fields });
const signal = new AbortController().signal;
const telemetry = { action: "telemetry", target: drone } as const;
const input = { messageId: "Sample-1", battery: "20", signal: "90" };

test("登记按编码规范化，只发送本次登记字段，拒绝同类重名编码与错误关联", () => {
  const clean = { ...data, nests: [], drones: [], tasks: [] };
  assert.ok(validOverview(clean, "S1"));
  const fields = { code: " n-1 ", name: " 虚构甲巢 ", droneId: drone.id, nestId: nest.id };
  const edit = { action: "register", kind: "nest" } as const;
  const command = post(edit, fields, clean);
  assert.equal(command.path, "/stations/S1/aerial/nests");
  assert.deepEqual(command.body, { name: "虚构甲巢", code: "N-1" });
  assert.throws(() => post(edit, fields), /已有同类编码/);
  assert.throws(() => post(edit, { ...fields, code: "-A" }), /字母/);
  assert.throws(() => post(edit, { ...fields, name: "虚".repeat(61) }), /60/);
  assert.deepEqual(post({ action: "register", kind: "drone" }, fields).body, {
    name: "虚构甲巢",
    code: "N-1",
    nestId: nest.id,
  });
  assert.throws(() => post({ action: "register", kind: "task" }, { ...fields, nestId: other.id }), /重新选择/);
  assert.deepEqual(post({ action: "register", kind: "task" }, fields).body, {
    name: "虚构甲巢",
    code: "N-1",
    nestId: nest.id,
    droneId: drone.id,
  });
});

test("未结束任务阻止改巢，改巢后旧任务仍属原机巢，保留历次读数和回执序号", () => {
  const edit = { action: "bind", target: drone } as const;
  assert.throws(() => post(edit, { nestId: other.id }), /未结束/);
  const finished = { ...latest, tasks: [done] };
  const move = post({ ...edit, target: recovered }, { nestId: other.id }, finished);
  assert.deepEqual(move.body, { version: 4, nestId: other.id });
  const changed: Equipment = { ...recovered, nestId: other.id, action: "bind", version: 5, messageId: null };
  const rebound = { ...finished, drones: [changed] };
  assert.ok(validOverview(rebound, "S1"));
  assert.ok(validHistory([drone, low, offline, recovered, changed], changed, rebound));
  assert.equal(validOverview({ ...rebound, tasks: [live] }, "S1"), false);
  assert.equal(post({ ...telemetry, target: changed }, input, rebound).body.sequence, 4);
});

test("在线校验百分比，离线不携带旧读数，低电持续至恢复且告警可核对", () => {
  for (const battery of ["", "-1", "1.5", "1e1", "101"])
    assert.throws(() => post(telemetry, { ...input, battery }), /电量/);
  assert.throws(() => post(telemetry, { ...input, messageId: " " }), /消息号/);
  const cmd = post(
    { ...telemetry, target: low },
    { ...input, online: false, messageId: "Sample-2" },
    { ...data, drones: [low], alerts: [alarm] },
  );
  assert.deepEqual(cmd.body, {
    version: 2,
    messageId: "Sample-2",
    sequence: 2,
    online: false,
    battery: null,
    signal: null,
  });
  assert.ok(validOverview(both, "S1"));
  assert.ok(validOverview(latest, "S1"));
  assert.equal(validOverview({ ...both, alerts: [lost] }, "S1"), false);
  assert.equal(validOverview({ ...both, alerts: [lost, { ...alarm, stationId: "S2" }] }, "S1"), false);
  assert.equal(validOverview({ ...latest, drones: [{ ...recovered, battery: 20 }] }, "S1"), false);
  assert.equal(validOverview({ ...latest, alerts: [{ ...latest.alerts[0], recoveredVersion: 7 }] }, "S1"), false);
});

test("进度不得倒退或跳过进行中，可同进度失败，结束后仅能由审核员补一次复核", () => {
  const receipt = { action: "receipt", target: task } as const;
  const fields = { progress: "35", note: " 虚构进度 " };
  assert.throws(() => post(receipt, { ...fields, status: "completed" }), /进行中/);
  const next = { ...receipt, target: live };
  const current = { ...data, tasks: [live] };
  for (const progress of ["34", "35", "100"])
    assert.throws(() => post(next, { ...fields, progress }, current), /进度|100/);
  assert.equal(post(next, { ...fields, status: "failed" }, current).body.progress, 35);
  assert.equal(post(next, { ...fields, status: "completed" }, current).body.progress, 100);
  const review = { action: "review", target: done } as const;
  const draft = { ...initialDraft(review), note: " 虚构复核 " };
  const ended = { ...data, tasks: [done] };
  assert.throws(() => prepare(ended, operator, review, draft), /权限/);
  assert.deepEqual(prepare(ended, reviewer, review, draft).body, { version: 3, note: "虚构复核" });
  assert.throws(
    () => prepare({ ...data, tasks: [reviewed] }, reviewer, { ...review, target: reviewed }, draft),
    /一次/,
  );
  assert.ok(validHistory([task, live, done, reviewed], reviewed, { ...data, tasks: [reviewed] }));
  assert.equal(validHistory([task, { ...live, nestId: other.id }, done], done, ended), false);
});

test("切站、错身份、错版和非虚构数据不进入写入", () => {
  const form = initialDraft(telemetry);
  for (const role of ["manager", "reviewer"] as const)
    assert.throws(() => prepare(data, { ...operator, role }, telemetry, form), /权限/);
  assert.throws(() => prepare(data, { ...operator, stationId: "S2" }, telemetry, form), /站点/);
  assert.throws(() => post(telemetry, input, latest), /版本/);
  assert.equal(validOverview({ ...data, drones: [{ ...drone, stationId: "S2" }] }, "S1"), false);
  assert.equal(validOverview({ ...data, nests: [nest, nest] }, "S1"), false);
  assert.equal(validOverview({ ...data, simulation: false } as unknown as Overview, "S1"), false);
});

test("任务草稿遇到改巢后需重新选择，历史不接受改巢篡改读数或复核改写原说明", () => {
  const edit = { action: "register", kind: "task" } as const;
  const draft = { ...initialDraft(edit), code: "T-2", name: "虚构待登记", droneId: drone.id, nestId: nest.id };
  const rebound: Equipment = { ...recovered, action: "bind", messageId: null, version: 5, nestId: other.id };
  const refreshed = { ...latest, drones: [rebound], tasks: [reviewed] };
  assert.equal(associationChanged(data, draft), false);
  assert.equal(associationChanged(refreshed, draft), true);
  assert.throws(() => prepare(refreshed, operator, edit, draft), /重新选择/);
  assert.equal(prepare(refreshed, operator, edit, { ...draft, nestId: other.id }).body.nestId, other.id);
  const wrong = { ...rebound, battery: 99 };
  assert.equal(validHistory([drone, low, offline, recovered, wrong], wrong, refreshed), false);
  assert.equal(validHistory([task, live, { ...done, note: "与复核记录不符" }, reviewed], reviewed, refreshed), false);
});

test("原消息重放核对目标版本，展示最新版本，缺版或错号不得确认", async (t) => {
  const calls: string[] = [];
  let history = [drone, low, offline, recovered];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push(`${init.method} ${path}`);
    if (init.method === "POST") {
      assert.deepEqual(JSON.parse(String(init.body)), {
        sequence: 1,
        version: 1,
        messageId: "Sample-1",
        online: true,
        battery: 20,
        signal: 90,
      });
      return Response.json(low);
    }
    return Response.json(path.endsWith("history") ? history : latest);
  });
  const command = post(telemetry, input);
  const result = await save(command, signal);
  assert.deepEqual(result.confirmed, low);
  assert.deepEqual(result.current, recovered);
  const base = "/api/stations/S1/aerial";
  assert.deepEqual(calls, [
    `POST ${base}/drones/${drone.id}/telemetry`,
    `GET ${base}`,
    `GET ${base}/drones/${drone.id}/history`,
  ]);
  history = [drone, low, recovered];
  await assert.rejects(save(command, signal), /历史/);
  history = [drone, { ...low, messageId: "other" }, offline, recovered];
  await assert.rejects(save(command, signal), /核实/);
});

test("错身份、站点、目标、版本和内容回执均拒绝，版本冲突与网络异常后只读重查", async (t) => {
  const actorId = "b".repeat(32);
  const reply = { ...low, actorId };
  const command = prepare(data, { ...operator, actorId }, telemetry, { ...initialDraft(telemetry), ...input });
  let response = () => Response.json(reply);
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requests.push(String(init.method));
    return init.method === "GET" ? Response.json({ ...data, drones: [reply], alerts: [alarm] }) : response();
  });
  for (const patch of [
    { id: other.id },
    { actorId: null },
    { role: "reviewer" },
    { stationId: "S2" },
    { version: 7 },
    { messageId: "other" },
    { signal: 61 },
    { battery: 19 },
    { nestId: other.id },
    { simulation: false },
  ]) {
    response = () => Response.json({ ...reply, ...patch });
    await assert.rejects(save(command, signal), /不匹配/);
  }
  response = () => Response.json({ error: "虚构版本冲突" }, { status: 409 });
  await assert.rejects(
    save(command, signal),
    (err) => err instanceof ApiError && err.status === 409 && err.message === "虚构版本冲突",
  );
  response = () => {
    throw new Error("虚构网络异常");
  };
  await assert.rejects(save(command, signal), /网络异常/);
  const before = requests.length;
  assert.deepEqual((await checkResult(command, signal)).confirmed, reply);
  assert.deepEqual(requests.slice(before), ["GET"]);
});

test("切站中止迟到回执，不再重读旧站", async (t) => {
  const controller = new AbortController();
  const mock = t.mock.method(globalThis, "fetch", async () => {
    controller.abort();
    return Response.json(low);
  });
  await assert.rejects(save(post(telemetry, input), controller.signal), { name: "AbortError" });
  assert.equal(mock.mock.callCount(), 1);
});

test("同一任务清单按身份和进度开放操作，保留历史入口及空态", () => {
  const render = (role: "operator" | "manager" | "reviewer", tasks: Task[]) =>
    renderToStaticMarkup(
      createElement(Records, {
        role,
        kind: "task",
        data: { ...data, tasks },
        open: () => undefined,
        edit: () => undefined,
      }),
    );
  assert.match(render("operator", []), /尚未登记任务/);
  assert.match(render("operator", [live]), /填进度/);
  assert.doesNotMatch(render("operator", [done]), /填进度|填复核/);
  assert.match(render("reviewer", [done]), /填复核/);
  assert.doesNotMatch(render("reviewer", [reviewed]), /填复核/);
  assert.doesNotMatch(render("manager", [live]), /登记任务|填进度|填复核/);
  assert.match(render("manager", [reviewed]), /虚构复核.*版本历史/);
});
