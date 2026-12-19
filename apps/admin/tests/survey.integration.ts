import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Detail } from "../src/app/dashboard/defects/defects";
import { associatedSurvey } from "../src/app/dashboard/defects/survey-gallery";
import { originals, selectImage } from "../src/app/dashboard/devices/_imagery/photos";
import { type Action, type Overview, validOverview } from "../src/app/dashboard/devices/_imagery/records";
import { type Draft, prepare, submit } from "../src/app/dashboard/devices/_imagery/submission";
import { fetchArchive, type Report, surveyPath, validReport } from "../src/app/dashboard/devices/_survey-report/report";
import { readGridReconciliation } from "../src/app/dashboard/reports/grid-reconciliation";
import { exportGridDays } from "../src/app/dashboard/reports/grid-reconciliation-export";
import { ReconciliationDetails, readingSummary } from "../src/app/dashboard/reports/grid-reconciliation-panel";
import type { GridReport } from "../src/app/dashboard/reports/grid-report";
import { ApiError, jsonRequest, stationPath } from "../src/lib/api";
import type { Role } from "../src/lib/power";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

if (
  !process.env.POWER_CLOUD_TEST_SERVER ||
  process.env.NEXT_PUBLIC_API_BASE !== process.env.POWER_CLOUD_TEST_SERVER ||
  !process.env.POWER_CLOUD_TEST_IMAGES
) {
  throw new Error("请使用 npm run test:api 启动专用临时库。");
}

const samples: string[] = JSON.parse(process.env.POWER_CLOUD_TEST_IMAGES);
const signal = new AbortController().signal;
const site = (resource: string) => stationPath("S1", resource);
const post = (url: string, body: Record<string, unknown>) =>
  jsonRequest<{ id: string }>("operator", site(url), signal, { method: "POST", body });
const rejected = (status: number) => (e: unknown) => e instanceof ApiError && e.status === status;

async function sample(n: number) {
  const bytes = Buffer.from(samples[n].split(",")[1], "base64");
  return selectImage(new File([bytes], `虚构色块-${n}.png`, { type: "image/png" }), signal);
}

async function task() {
  const nestId = (await post("aerial/nests", { code: "N-1", name: "虚构机巢" })).id;
  const droneId = (await post("aerial/drones", { code: "D-1", name: "虚构无人机", nestId })).id;
  const { id } = await post("aerial/tasks", { code: "T-1", name: "虚构巡检任务", nestId, droneId });
  for (const [i, status] of ["inProgress", "completed"].entries()) {
    await post(`aerial/tasks/${id}/receipts`, {
      version: i + 1,
      sequence: i + 1,
      status,
      progress: (i + 1) * 50,
      messageId: `demo-${i}`,
      note: "虚构回执",
    });
  }
  const date = "2028-02-29";
  const template = await post("aerial/templates", { code: "R-1", name: "虚构复检次序", deviceIds: ["S1-D1"] });
  const plan = await post("aerial/plans", {
    code: "P-1",
    name: "虚构复检计划",
    templateId: template.id,
    templateVersion: 1,
    nestId,
    droneId,
    schedule: "once",
    startDate: date,
    endDate: date,
    intervalDays: null,
    enabled: true,
  });
  const second = await post(`aerial/plans/${plan.id}/tasks`, { version: 1, date, code: "T-2", name: "虚构计划复检" });
  await post(`aerial/tasks/${second.id}/arrivals`, {
    version: 1,
    sequence: 1,
    messageId: "a-1",
    deviceId: "S1-D1",
    note: "虚构到点",
  });
  await post(`aerial/tasks/${second.id}/receipts`, {
    version: 2,
    sequence: 2,
    messageId: "a-2",
    status: "completed",
    progress: 100,
    note: "虚构完成",
  });
  await post(`aerial/templates/${template.id}/revisions`, { version: 1, name: "虚构新版", deviceIds: ["S1-D3"] });
  return { taskId: id, secondId: second.id };
}

test("虚构航巡经后台客户端退回更正、复核建单、原图回看与报告下载，工单变化后拒绝旧包", async (t) => {
  const { taskId, secondId } = await task();
  const draft: Draft = {
    taskId,
    deviceId: "S1-D1",
    note: "虚构判读",
    finding: "abnormal",
    point: { x: 321, y: 750 },
    categoryId: "INV-TEMP",
    categoryVersion: 1,
    photos: { visible: await sample(0), thermal: await sample(1) },
  };
  async function write(action: Action, role: Role = "operator") {
    const data = await jsonRequest<Overview>(role, site("imagery"), signal);
    assert.ok(validOverview(data, "S1"));
    const item = data.items.find((i) => i.taskId === taskId && i.deviceId === draft.deviceId);
    const request = prepare({ stationId: "S1", role, actorId: null }, data, item, action, draft);
    const { saved } = await submit(request, signal);
    assert.ok(saved);
    if (action === "approve") assert.deepEqual((await submit(request, signal)).saved, saved);
    return saved;
  }
  await write("capture");
  await write("interpret");
  draft.photos = { visible: await sample(2), thermal: await sample(3) };
  draft.taskId = secondId;
  await write("recapture");
  await write("compare");
  await write("return", "reviewer");
  draft.point = { x: 612, y: 415 };
  await write("compare");
  const approved = await write("approve", "reviewer");
  assert.ok(approved.defectId);
  const order = await jsonRequest<Detail>("manager", site(`defects/${approved.defectId}`), signal);
  const date = order.reportedAt.slice(0, 10);
  const month = date.slice(0, 7);
  const index = Number(month.slice(5));
  const query = `year=${month.slice(0, 4)}&startMonth=${index}&endMonth=${index}&status=all`;
  const read = <T>(path: string) => jsonRequest<T>("manager", site(path), signal);
  const grid = await read<GridReport>(`reports/grid?${query}`);
  const before = await readGridReconciliation("S1", month, grid, query, read);
  const dailyCsv = (reading: typeof before) =>
    exportGridDays({ role: "manager", actorId: null, stationId: "S1", month, grid, query, reading }, signal);
  assert.ok((await dailyCsv(before)).name.includes("逐日核对"));
  const day = before.data.days.find((d) => d.date === date);
  assert.ok(day);
  assert.deepEqual(
    day.tickets?.filter((t) => t.id === order.id).map((t) => t.lostKwh),
    [null],
  );
  assert.ok(day.notes.includes("工单损失未填全"));
  assert.equal(day.delta, null);
  const evidence = `imagery/${approved.id}/evidence`;
  const data = await jsonRequest<Overview>("manager", site(evidence), signal);
  const linked = associatedSurvey(data, order);
  assert.ok(linked);
  assert.equal(linked.version, 7);
  const images = await originals({ stationId: "S1", role: "manager", actorId: null }, linked, signal);
  assert.equal(images.size, 4);
  await assert.rejects(jsonRequest("operator", stationPath("S2", evidence), signal), rejected(403));
  const filters = { taskId, deviceId: draft.deviceId };
  const root = surveyPath("S1", filters);
  const report = await jsonRequest<Report>("manager", root, signal);
  assert.ok(validReport(report, "S1", filters));
  assert.equal(report.items[0].recaptureTaskId, secondId);
  const planned = report.tasks.find((t) => t.id === secondId);
  assert.deepEqual(planned?.deviceIds, ["S1-D1"]);
  assert.equal(planned?.templateVersion, 1);
  assert.equal(planned?.templateName, "虚构复检次序");
  assert.equal(report.tasks.find((t) => t.id === taskId)?.deviceIds, undefined);
  assert.deepEqual(
    report.items.map((item) => item.defectId),
    [order.id],
  );
  const download = (version: Report) => fetchArchive("manager", "S1", filters, version, signal);
  const { blob: archive, name } = await download(report);
  assert.equal(name, `电力云平台-航巡报告-S1-虚构-${report.snapshot.slice(0, 8)}.zip`);
  assert.equal(archive.type, "application/zip");
  assert.deepEqual([...new Uint8Array(await archive.slice(0, 4).arrayBuffer())], [80, 75, 3, 4]);
  await post(`defects/${order.id}/actions`, { version: order.version, action: "start" });
  await assert.rejects(download(report), rejected(409));
  // 开工只改流程版本，已填损失量和月度合计都未变化。
  await assert.rejects(dailyCsv(before), rejected(409));
  const revised = await readGridReconciliation("S1", month, grid, query, read);
  assert.notEqual(revised.snapshot, before.snapshot);
  const entries = revised.data.days.flatMap((d) => d.tickets ?? []).filter((t) => t.id === order.id);
  assert.deepEqual(
    entries.map((t) => [t.version, t.lostKwh]),
    [[2, null]],
  );
  const current = await jsonRequest<Report>("manager", root, signal);
  assert.notEqual(current.snapshot, report.snapshot);
  assert.equal(current.items[0].defect?.version, 2);
  const previousDigest = createHash("sha256")
    .update(new Uint8Array(await archive.arrayBuffer()))
    .digest("base64");
  const replay = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(archive, { headers: { "Content-Digest": `sha-256=:${previousDigest}:` } }),
  );
  try {
    await assert.rejects(download(current), { status: 502, message: /快照/ });
  } finally {
    replay.mock.restore();
  }
  assert.equal((await download(current)).blob.type, "application/zip");

  const path = `defects/${order.id}/actions`;
  await post(path, { version: 2, action: "submit", note: "虚构消缺核对", proposedLostKwh: 0 });
  const pending = await readGridReconciliation("S1", month, grid, query, read);
  const summary = readingSummary(pending.data, pending.asOf, pending.snapshot);
  assert.ok(summary);
  assert.equal(pending.data.knownCount, revised.data.knownCount);
  await jsonRequest("reviewer", site(path), signal, {
    method: "POST",
    body: { version: 3, action: "archive", confirmLostKwh: 0 },
  });
  const closed = await readGridReconciliation("S1", month, grid, query, read);
  assert.notEqual(closed.snapshot, pending.snapshot);
  await assert.rejects(dailyCsv(pending), rejected(409));
  const lines = decodeURIComponent((await dailyCsv(closed)).href.split(",")[1]).split("\r\n");
  assert.equal(lines.length, closed.data.days.length + 2);
  const record = lines[Number(date.slice(8))].split(",");
  assert.equal(record[1], `"${date}"`);
  assert.equal(closed.data.ticketCount, pending.data.ticketCount);
  assert.equal(closed.data.knownCount, pending.data.knownCount + 1);
  const latest = closed.data.days.find((d) => d.date === date);
  assert.ok(latest?.tickets);
  assert.equal(latest.tickets.find((ticket) => ticket.id === order.id)?.lostKwh, 0);
  assert.deepEqual(record.slice(9, 12), [
    String(latest.tickets.length),
    String(latest.known),
    String(latest.ticketLoss),
  ]);
  const html = renderToStaticMarkup(
    createElement(ReconciliationDetails, {
      ...closed,
      unit: "kWh",
      changed: true,
      previous: summary,
    }),
  );
  assert.ok(html.includes("损失变化 · 1 天"));
  const count = latest.tickets.length;
  assert.ok(html.includes(`工单已填 ${day.known}/${count} → ${latest.known}/${count} 单`));
  await assert.rejects(download(current), rejected(409));
});
