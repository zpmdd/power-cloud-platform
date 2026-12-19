import {
  allowed,
  type Context,
  type Drill,
  type Action as DrillAction,
  deviceNames,
  type List,
  steps,
  validList,
} from "../src/app/dashboard/tickets/_drills/records";
import { prepare, resolveRequest } from "../src/app/dashboard/tickets/_drills/submit";
import { ApiError, fetchFile, jsonRequest, stationPath } from "../src/lib/api";
import {
  allowedActions,
  type Device,
  type DeviceDetail,
  type Energy,
  type Plan,
  type Revision,
  type Role,
  reconcile,
  type Station,
  type Task,
  type TaskAction,
} from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

if (!process.env.POWER_CLOUD_TEST_SERVER || process.env.NEXT_PUBLIC_API_BASE !== process.env.POWER_CLOUD_TEST_SERVER) {
  throw new Error("请使用 npm run test:api 启动专用临时库。");
}

const signal = new AbortController().signal;
const path = (resource: string) => stationPath("S1", resource);
const read = <T>(role: Role, resource: string) => jsonRequest<T>(role, path(resource), signal);
const status = (expected: number) => (error: unknown) => error instanceof ApiError && error.status === expected;

test("两种虚构演练票按各角色实际回执退回重送并归档，既有档案不变", async () => {
  const devices = deviceNames(await read<DeviceDetail[]>("operator", "devices"), "S1");
  assert.ok(devices?.size);
  const before = await read("manager", "tickets");
  const manager: Context = { stationId: "S1", actorId: null, role: "manager", devices };
  const actions: DrillAction[] = [
    "fill",
    "return",
    "resubmit",
    "approve",
    "issue",
    "permit",
    "execute",
    "finish",
    "archive",
  ];
  for (const type of ["work", "operation"] as const) {
    let row: Drill | null = null;
    for (const [index, action] of actions.entries()) {
      const ctx: Context = { ...manager, role: steps[action].role };
      if (row) row = await read<Drill>(ctx.role, `permit-drills/${row.id}`);
      const request = prepare(ctx, row, action, {
        type,
        deviceId: "S1-D1",
        title: index < 2 ? "虚构初稿" : "虚构更正稿",
        note: "虚构核对",
      });
      assert.ok(typeof request !== "string");
      assert.equal((await resolveRequest(manager, request, signal, false)).kind, "conflict");
      const saved = await resolveRequest(ctx, request, signal, false);
      assert.ok(saved.kind === "saved");
      assert.deepEqual(await resolveRequest(ctx, request, signal, true), saved);
      assert.equal(saved.row.version, index + 1);
      assert.equal(saved.row.status, steps[action].to);
      row = saved.row;
    }
    assert.ok(row);
    const sealed = await read<Drill>("manager", `permit-drills/${row.id}`);
    assert.equal(sealed.title, "虚构更正稿");
    const query = `type=${type}&id=${sealed.id}`;
    const view = await read<{ recordCount: number; stepCount: number; snapshot: string; csvSha256: string }>(
      "manager",
      `permit-drills/receipts?${query}`,
    );
    assert.deepEqual([view.recordCount, view.stepCount], [1, 9]);
    assert.match(view.csvSha256, /^[a-f0-9]{64}$/);
    const receipt = await fetchFile(
      "manager",
      path(`permit-drills/receipts/export?${query}&snapshot=${view.snapshot}`),
      signal,
      view.csvSha256,
    );
    assert.match(receipt.type, /^text\/csv(?:;|$)/);
    const lines = (await receipt.text()).trimEnd().split("\r\n");
    assert.equal(lines.length, 10);
    assert.match(lines[2], /审核退回.*虚构初稿.*虚构更正稿/);
    assert.ok(lines[9].includes("演练归档") && lines[9].includes(sealed.id));
    assert.deepEqual(allowed(manager, sealed), []);
    assert.deepEqual(
      sealed.history.map((event) => event.action),
      actions,
    );
    await assert.rejects(jsonRequest("operator", stationPath("S2", `permit-drills/${row.id}`), signal), status(403));
  }
  const list = await read<List>("manager", "permit-drills");
  assert.ok(validList(manager, list));
  assert.equal(list.items.length, 2);
  assert.deepEqual(await read("manager", "tickets"), before);
});

test("运行员修订一天，核对月报、计划、历史、CSV 和版本冲突", async () => {
  const url = "energy?month=2026-11";
  const before = await read<Energy>("operator", url);
  const first = before.days[0];
  const change = { kwh: first.kwh + 87, version: first.version, reason: "虚构样例读数核对" };
  const revise = (role: Role) =>
    jsonRequest<Energy>(role, path(`energy/${first.date}`), signal, {
      method: "PUT",
      body: change,
    });
  await assert.rejects(revise("manager"), status(403));
  const after = await revise("operator");
  assert.equal(after.actualKwh, before.actualKwh + 87);
  assert.equal(after.planKwh, before.planKwh);
  assert.equal(after.days[0].version, first.version + 1);
  assert.equal(reconcile(after).difference, 0);
  await assert.rejects(revise("operator"), status(409));
  assert.deepEqual(await read<Energy>("reviewer", url), after);
  const [log] = await read<Revision[]>("operator", `energy/${first.date}/history`);
  assert.equal(log.beforeKwh, first.kwh);
  assert.equal(log.kwh, change.kwh);
  assert.equal(log.reason, change.reason);
  const csv = await fetchFile("operator", path("export?month=2026-11"), signal);
  assert.match(csv.type, /text\/csv/);
  const rows = (await csv.text()).trim().split(/\r?\n/).slice(1);
  assert.equal(rows.length, 30);
  assert.equal(rows[0], `S1,${first.date},${change.kwh},${first.version + 1}`);
  assert.equal(
    rows.reduce((sum, row) => sum + Number(row.split(",")[2]), 0),
    after.actualKwh,
  );
  assert.deepEqual((await read<Energy>("operator", "energy?month=2026-09")).days, []);
});

test("按方案派发巡检，退回、重新提交并归档，显式核对每个角色与历史", async () => {
  const [plan] = await read<Plan[]>("operator", "plans");
  const created = await jsonRequest<Task>("operator", path("tasks"), signal, {
    method: "POST",
    body: { planId: plan.id },
  });
  const act = (task: Task, role: Role, action: TaskAction, note: string) => {
    assert.ok(allowedActions(role, task.status).includes(action));
    return jsonRequest<Task>(role, path(`tasks/${task.id}/actions`), signal, {
      method: "POST",
      body: { action, note, version: task.version },
    });
  };
  assert.equal(created.status, "assigned");
  await assert.rejects(act(created, "operator", "submit", "   "), status(400));
  const submitted = await act(created, "operator", "submit", "虚构样例首次检查");
  await assert.rejects(act(created, "operator", "submit", "虚构样例并发操作"), status(409));
  const returned = await act(submitted, "reviewer", "return", "补充设备编号");
  assert.equal(returned.status, "returned");
  const redone = await act(returned, "operator", "submit", "虚构设备 01 已检查");
  const archived = await act(redone, "reviewer", "archive", "已核对编号");
  assert.equal(archived.status, "archived");
  assert.equal(archived.result, redone.result);
  assert.deepEqual(
    archived.history.map(({ action }) => action),
    ["assign", "submit", "return", "submit", "archive"],
  );
  assert.equal(archived.history[2].note, "补充设备编号");
  const [stored] = await read<Task[]>("manager", "tasks");
  assert.deepEqual(stored, archived);
});

test("切换角色后，授权站点、设备详情、附件和站月导出保持相同范围", async () => {
  const sites = async (role: Role) => (await jsonRequest<Station[]>(role, "/stations", signal)).map((item) => item.id);
  assert.deepEqual(await sites("manager"), ["S1", "S2"]);
  assert.deepEqual(await sites("operator"), ["S1"]);
  assert.deepEqual(await sites("reviewer"), ["S1"]);
  for (const id of ["S1", "S2"]) {
    const resource = (suffix: string) => stationPath(id, suffix);
    const [device] = await jsonRequest<Device[]>("manager", resource("devices"), signal);
    const detailPath = resource(`devices/${device.id}`);
    const detail = await jsonRequest<DeviceDetail>("manager", detailPath, signal);
    assert.equal(detail.stationId, id);
    const attachment = resource(`attachments/${detail.attachmentId}`);
    const text = await (await fetchFile("manager", attachment, signal)).text();
    assert.ok(text.includes(id) && text.includes(detail.model));
    const csv = resource("export?month=2026-11");
    const data = await (await fetchFile("manager", csv, signal)).text();
    assert.ok(
      data
        .trim()
        .split(/\r?\n/)
        .slice(1)
        .every((row) => row.startsWith(`${id},`)),
    );
    if (id === "S2") {
      await assert.rejects(jsonRequest("operator", detailPath, signal), status(403));
      await assert.rejects(fetchFile("operator", attachment, signal), status(403));
      await assert.rejects(fetchFile("reviewer", csv, signal), status(403));
    }
  }
});
