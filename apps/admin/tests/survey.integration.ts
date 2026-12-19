import type { Detail } from "../src/app/dashboard/defects/defects";
import { associatedSurvey } from "../src/app/dashboard/defects/survey-gallery";
import { originals, selectImage } from "../src/app/dashboard/devices/_imagery/photos";
import { type Action, type Overview, validOverview } from "../src/app/dashboard/devices/_imagery/records";
import { type Draft, prepare, submit } from "../src/app/dashboard/devices/_imagery/submission";
import { fetchArchive, type Report, surveyPath, validReport } from "../src/app/dashboard/devices/_survey-report/report";
import { ApiError, jsonRequest, stationPath } from "../src/lib/api";
import type { Role } from "../src/lib/power";
import assert from "node:assert/strict";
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
  return id;
}

test("虚构航巡经后台客户端退回更正、复核建单、原图回看与报告下载，工单变化后拒绝旧包", async () => {
  const taskId = await task();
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
  await write("recapture");
  await write("compare");
  await write("return", "reviewer");
  draft.point = { x: 612, y: 415 };
  await write("compare");
  const approved = await write("approve", "reviewer");
  assert.ok(approved.defectId);
  const order = await jsonRequest<Detail>("manager", site(`defects/${approved.defectId}`), signal);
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
  const current = await jsonRequest<Report>("manager", root, signal);
  assert.notEqual(current.snapshot, report.snapshot);
  assert.equal(current.items[0].defect?.version, 2);
  assert.equal((await download(current)).blob.type, "application/zip");
});
