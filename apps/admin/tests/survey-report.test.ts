import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { Cases, Statistics } from "../src/app/dashboard/devices/_survey-report/details";
import {
  type Filters,
  fetchArchive,
  monthError,
  type Report,
  surveyPath,
  validReport,
} from "../src/app/dashboard/devices/_survey-report/report";
import { Archive, surveyOptions } from "../src/app/dashboard/devices/_survey-report/survey-report";
import { jsonRequest } from "../src/lib/api";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

const sid = "DEMO";
const deviceId = `${sid}-D1`;
const taskId = "a".repeat(32);
const second = "b".repeat(32);
const caseId = "c".repeat(32);
const defectId = "d".repeat(32);
const firstAt = "2024-02-29T23:59:59+08:00";
const at = "2024-03-01T00:00:00+08:00";
const mark = { x: 0, y: 0, note: "虚构判读" };
const category = { categoryId: "DEMO", categoryName: "虚构类别" };
const signal = () => new AbortController().signal;
const photo = (n: string) => ({
  id: n.repeat(32),
  name: "虚构图.png",
  size: 76,
  mime: "image/png" as const,
  sha256: n.repeat(64),
});
const filters: Filters = {
  taskId: second,
  deviceId,
  caseId,
  startMonth: "2024-02",
  endMonth: "2024-02",
  status: "approved",
  finding: "abnormal",
  defectStatus: "archived",
};

function sample(): Report {
  const summary = {
    total: 1,
    coveredTasks: 1,
    completedTasks: 1,
    coveredDevices: 1,
    availableDevices: 1,
    paired: 1,
    approved: 1,
    returns: 1,
    defects: 1,
    archived: 1,
    byStatus: { pending: 0, interpreted: 0, paired: 0, submitted: 0, returned: 0, approved: 1 },
    byInitial: { unknown: 0, clear: 1, abnormal: 0 },
    byFinding: { unknown: 0, clear: 0, abnormal: 1 },
    byDefectStatus: { reported: 0, submitted: 0, returned: 0, archived: 1, none: 0 },
    byCategory: [{ ...category, count: 1 }],
  };
  return {
    stationId: sid,
    simulation: true,
    notice: "本机虚构报告",
    filters: { ...filters },
    tasks: [taskId, second, "f".repeat(32)].map((id, i) => ({
      id,
      code: `T-${i}`,
      name: "虚构任务",
      version: 3,
      nestId: "1".repeat(32),
      droneId: "2".repeat(32),
      note: "虚构完成",
      reviewNote: null,
      count: i === 2 ? 0 : 1,
    })),
    devices: [{ id: deviceId, name: "虚构设备", type: "虚构类型", count: 1 }],
    snapshot: "a".repeat(64),
    exportBlocked: null,
    summary,
    periods: [{ ...structuredClone(summary), month: "2024-02" }],
    items: [
      {
        id: caseId,
        stationId: sid,
        taskId,
        deviceId,
        recaptureTaskId: second,
        capturedAt: firstAt,
        updatedAt: at,
        status: "approved",
        version: 7,
        initialFinding: "clear",
        finding: "abnormal",
        returnCount: 1,
        history: [
          {
            version: 1,
            role: "operator",
            at: firstAt,
            action: "capture",
            taskId,
            deviceId,
            visible: photo("1"),
            thermal: photo("2"),
          },
          { version: 2, role: "operator", at: firstAt, action: "interpret", ...mark, finding: "clear" },
          {
            version: 3,
            role: "operator",
            at,
            action: "recapture",
            taskId: second,
            deviceId,
            visible: photo("3"),
            thermal: photo("4"),
          },
          { version: 4, role: "operator", at, action: "compare", ...mark, finding: "clear" },
          { version: 5, role: "reviewer", at, action: "return", note: "虚构退回意见" },
          {
            version: 6,
            role: "operator",
            at,
            action: "compare",
            ...mark,
            ...category,
            categoryVersion: 1,
            finding: "abnormal",
          },
          { version: 7, role: "reviewer", at, action: "approve", note: "虚构复核意见" },
        ],
        defectId,
        defect: {
          id: defectId,
          ...category,
          reportedAt: at,
          status: "archived",
          version: 3,
          result: "虚构消缺",
          history: [
            { version: 1, at, role: "reviewer", action: "report", status: "reported", note: "虚构报缺" },
            { version: 2, at, role: "operator", action: "submit", status: "submitted", note: "虚构消缺" },
            { version: 3, at, role: "reviewer", action: "archive", status: "archived", note: "虚构归档" },
          ],
        },
      },
    ],
  };
}

test("单独核对两批的计划版次与设备范围，兼容无计划的手工任务", () => {
  const data = sample();
  const plan = {
    planId: "5".repeat(32),
    planVersion: 2,
    templateId: "6".repeat(32),
    templateVersion: 4,
    templateName: "虚构次序",
    plannedDate: "2024-02-29",
    deviceIds: [deviceId],
  };
  Object.assign(data.tasks[1], plan);
  assert.ok(validReport(data, sid, filters));
  const row = renderToStaticMarkup(createElement(Cases, { data, only: () => undefined }));
  assert.match(row, /计划日期 2024-02-29.*计划 V2.*虚构次序 V4.*任务登记时的设备次序.*DEMO-D1/);
  for (const invalid of [
    { deviceIds: ["OTHER-D1"] },
    { deviceIds: [deviceId, deviceId] },
    { deviceIds: [`${sid}-D2`] },
    { deviceIds: undefined },
    { templateVersion: 0 },
    { planVersion: undefined },
    { plannedDate: "2023-02-29" },
  ]) {
    Object.assign(data.tasks[1], plan, invalid);
    assert.equal(validReport(data, sid, filters), false, JSON.stringify(invalid));
  }
  Object.assign(data.tasks[1], plan);
  Object.assign(data.tasks[0], plan, { deviceIds: [`${sid}-D3`] });
  assert.equal(validReport(data, sid, filters), false);
});

const archiveMarkup = (data: Report) =>
  renderToStaticMarkup(
    createElement(Archive, { data, role: "manager", sid, filters: data.filters, reload: () => undefined }),
  );

test("首批月份可单边查询，清筛选去空值，按复检任务和单号缩小时保留其他条件", () => {
  assert.equal(monthError({ startMonth: "2024-02" }), undefined);
  assert.match(monthError({ startMonth: "2024-13" }) ?? "", /月份/);
  assert.match(monthError({ endMonth: "2024-02", startMonth: "2024-03" }) ?? "", /起月/);
  assert.equal(
    surveyPath(sid, { caseId: "", endMonth: "2024-02", status: "" }),
    "/stations/DEMO/survey-reports?endMonth=2024-02",
  );
  assert.equal(surveyPath(sid, {}), "/stations/DEMO/survey-reports");
  const data = sample();
  assert.ok(validReport(data, sid, filters));
  assert.ok(validReport(data, sid, { ...filters }));
  assert.equal(
    data.tasks.reduce((n, t) => n + t.count, 0),
    2,
  );
  assert.equal(data.summary.total, 1);
  assert.equal(validReport(data, sid, { ...filters, taskId }), false);
  assert.equal(validReport(data, sid, { ...filters, caseId: "" }), false);
  assert.equal(validReport(data, "OTHER", filters), false);
});

test("任务和设备仅在各自选全部时显示单数，选定后仍保留零单候选", () => {
  const data = sample();
  data.devices.push({ ...data.devices[0], id: "DEMO-D2", count: 0 });
  const tasks = data.tasks.map(({ id, code, name }) => ({ id, name: `${code} · ${name}` }));
  const devices = data.devices.map(({ id, name }) => ({ id, name: `${name} · ${id}` }));
  assert.deepEqual(surveyOptions(data, filters), { tasks, devices });
  const all = surveyOptions(data, {});
  assert.deepEqual(
    all.tasks?.map((t) => t.name),
    ["T-0 · 虚构任务（1 单）", "T-1 · 虚构任务（1 单）", "T-2 · 虚构任务（0 单）"],
  );
  assert.deepEqual(
    all.devices?.map((d) => d.name),
    ["虚构设备 · DEMO-D1（1 单）", "虚构设备 · DEMO-D2（0 单）"],
  );
  assert.deepEqual(surveyOptions(data, { ...filters, taskId: "" }), { tasks: all.tasks, devices });
  assert.deepEqual(surveyOptions(data, { ...filters, deviceId: "" }), { tasks, devices: all.devices });
});

test("空站与有已完成任务但零命中分开，保留任务设备基数，不虚构月份或空包", () => {
  const data = sample();
  data.filters = {};
  data.items = [];
  data.periods = [];
  data.tasks = [];
  data.devices[0].count = 0;
  data.exportBlocked = "没有符合条件的影像单，无法导出";
  data.summary = {
    total: 0,
    coveredTasks: 0,
    completedTasks: 0,
    coveredDevices: 0,
    availableDevices: 1,
    paired: 0,
    approved: 0,
    returns: 0,
    defects: 0,
    archived: 0,
    byStatus: { pending: 0, interpreted: 0, paired: 0, submitted: 0, returned: 0, approved: 0 },
    byInitial: { unknown: 0, clear: 0, abnormal: 0 },
    byFinding: { unknown: 0, clear: 0, abnormal: 0 },
    byDefectStatus: { reported: 0, submitted: 0, returned: 0, archived: 0, none: 0 },
    byCategory: [],
  };
  assert.ok(validReport(data, sid, {}));
  const show = () => renderToStaticMarkup(createElement(Statistics, { data }));
  assert.match(show(), /0 \/ 0/);
  data.tasks = sample().tasks.map((t) => ({ ...t, count: 0 }));
  data.summary.completedTasks = 3;
  assert.ok(validReport(data, sid, {}));
  assert.match(show(), /0 \/ 3/);
  data.filters = { taskId };
  data.summary.completedTasks = 1;
  assert.ok(validReport(data, sid, { taskId }));
  assert.doesNotMatch(show(), /<table/);
  assert.match(archiveMarkup(data), /<button[^>]* disabled=.*无法导出/);
});

test("跨月明细只列首批月，按原图顺序保留退回、更正、复核和工单处理", () => {
  const data = sample();
  const totals = renderToStaticMarkup(createElement(Statistics, { data }));
  assert.match(totals, /2024-02/);
  assert.doesNotMatch(totals, /2024-03/);
  const row = renderToStaticMarkup(createElement(Cases, { data, only: () => undefined }));
  assert.match(row, /001-1.*001-2.*001-3.*001-4/);
  for (const id of ["1", "2", "3", "4"]) assert.ok(row.includes(id.repeat(32)));
  assert.match(row, /虚构退回意见.*更正复检意见.*虚构复核意见.*关联缺陷单.*虚构消缺.*虚构归档/);
  assert.match(archiveMarkup(data), /下载报告 ZIP/);
  assert.doesNotMatch(archiveMarkup(data), /<button[^>]* disabled=/);
});

test("航巡报告首批、复核和关联缺陷单按原单东八区展示，历史六月末不跳月", () => {
  const data = sample();
  const time = "1991-06-30T23:59:59+08:00";
  data.filters = { ...data.filters, startMonth: "1991-06", endMonth: "1991-06" };
  data.periods[0].month = "1991-06";
  const item = data.items[0];
  item.capturedAt = time;
  item.updatedAt = time;
  for (const step of item.history) step.at = time;
  assert.ok(item.defect);
  item.defect.reportedAt = time;
  for (const step of item.defect.history) step.at = time;
  assert.ok(validReport(data, sid, data.filters));
  const row = renderToStaticMarkup(createElement(Cases, { data, only: () => undefined }));
  assert.match(row, /首批 1991-06-30 23:59:59/);
  assert.match(row, /报缺于 1991-06-30 23:59:59/);
  assert.doesNotMatch(row, /1991-07-01/);
});

test("报告内两批四张图的摘要必须各不相同", () => {
  for (const which of [0, 2]) {
    const report = sample();
    const source = report.items[0].history[0];
    const other = report.items[0].history[which];
    assert.ok("visible" in source && "thermal" in other);
    other.thermal.sha256 = source.visible.sha256;
    assert.equal(validReport(report, sid, filters), false);
  }
});

test("工单按动作核对每一步状态，允许退回再提交，不能重复开始或归档后继续", () => {
  const data = sample();
  const order = data.items[0].defect;
  assert.ok(order);
  const [report, submit, archive] = order.history;
  const begin = { ...submit, action: "start" as const, status: "reported" as const, note: "" };
  const returned = { ...archive, action: "return" as const, status: "returned" as const, note: "虚构退回" };
  const progress = { ...begin, action: "progress" as const, status: "returned" as const, note: "虚构进展" };
  const check = (...steps: (typeof submit)[]) => {
    order.history = steps.map((s, i) => ({ ...s, version: i + 1 }));
    order.version = steps.length;
    return validReport(data, sid, filters);
  };
  assert.ok(check(report, begin, submit, returned, progress, submit, archive));
  assert.ok(check(report, submit, returned, { ...begin, status: "returned" }, submit, archive));
  assert.equal(check(report, { ...begin, status: "archived" }, submit, archive), false);
  assert.equal(check(report, begin, begin, submit, archive), false);
  assert.equal(check(report, report, submit, archive), false);
  assert.equal(check(report, submit, archive, submit, archive), false);
  assert.equal(check(report, returned, submit, archive), false);
  assert.equal(check(report, submit, submit, archive), false);
  assert.equal(check(report, submit, returned, { ...progress, status: "reported" }, submit, archive), false);
  assert.equal(check(report, { ...submit, note: "" }, archive), false);
});

test("影像或工单历史错版、跨站、错误条件、批次、分组、快照缺失均拒绝", () => {
  const bad: ((r: Report) => void)[] = [
    (r) => {
      r.items[0].stationId = "OTHER";
    },
    (r) => {
      r.items[0].history[2].version = 2;
    },
    (r) => {
      r.items[0].defectId = caseId;
    },
    (r) => {
      r.items[0].defect = null;
    },
    (r) => {
      if (r.items[0].defect) r.items[0].defect.history[2].version = 4;
    },
    (r) => {
      r.items[0].recaptureTaskId = taskId;
    },
    (r) => {
      r.items[0].returnCount = 0;
    },
    (r) => {
      r.tasks[2].count = 1;
    },
    (r) => {
      r.devices[0].id = "OTHER-D1";
    },
    (r) => {
      r.periods[0].month = "2024-03";
    },
    (r) => {
      r.summary.total = 2;
    },
    (r) => {
      r.filters.status = "returned";
    },
    (r) => {
      r.filters.startMonth = "2024-03";
      r.filters.endMonth = "2024-03";
    },
    (r) => {
      r.filters.defectStatus = "none";
    },
    (r) => {
      r.snapshot = "";
    },
  ];
  for (const change of bad) {
    const data = sample();
    change(data);
    assert.equal(validReport(data, sid, data.filters), false, String(change));
  }
});

test("缺复检批、未判读和无工单保留原状，禁用下载，不发请求", async (t) => {
  const data = sample();
  const item = data.items[0];
  Object.assign(item, {
    status: "pending",
    version: 1,
    history: item.history.slice(0, 1),
    updatedAt: firstAt,
    recaptureTaskId: null,
    initialFinding: null,
    finding: null,
    returnCount: 0,
    defectId: null,
    defect: null,
  });
  data.filters = { taskId, status: "pending", finding: "unknown", defectStatus: "none" };
  data.tasks[1].count = 0;
  for (const s of [data.summary, data.periods[0]]) {
    Object.assign(s, { paired: 0, approved: 0, returns: 0, defects: 0, archived: 0, byCategory: [] });
    s.byInitial = s.byFinding = { unknown: 1, clear: 0, abnormal: 0 };
    s.byStatus.pending = 1;
    s.byStatus.approved = 0;
    s.byDefectStatus.archived = 0;
    s.byDefectStatus.none = 1;
  }
  data.exportBlocked = "缺复检批，请缩小范围";
  assert.ok(validReport(data, sid, data.filters));
  assert.match(archiveMarkup(data), /<button[^>]* disabled=.*缺复检批/);
  const stub = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("不应联网");
  });
  await assert.rejects(fetchArchive("operator", sid, data.filters, data, signal()), /缺复检批/);
  data.exportBlocked = null;
  assert.equal(validReport(data, sid, data.filters), false);
  await assert.rejects(fetchArchive("manager", "OTHER", filters, sample(), signal()), /本站/);
  await assert.rejects(fetchArchive("manager", sid, {}, sample(), signal()), /当前条件/);
  assert.equal(stub.mock.callCount(), 0);
});

// 仅构造客户端要读取的 ZIP 头尾。完整 ZIP 与真实旧包重放由联调验证。
function envelope(snapshot: string) {
  const end = new Uint8Array(22);
  end.set([80, 75, 5, 6]);
  end[20] = snapshot.length;
  return Uint8Array.of(80, 75, 3, 4, ...end, ...new TextEncoder().encode(snapshot));
}
const bytes = envelope("a".repeat(64));
const digest = (body: Uint8Array) => `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;
function response(contentDigest: string | null = digest(bytes), type = "application/zip", body = bytes) {
  const headers = new Headers({ "Content-Type": type });
  if (contentDigest !== null) headers.set("Content-Digest", contentDigest);
  return new Response(body, { headers });
}

test("管理者同条件只读下载，工单更新后旧快照失败，保留条件重查才使用新快照", async (t) => {
  const before = sample();
  const order = before.items[0].defect;
  assert.ok(order);
  order.version = 1;
  order.history.splice(1);
  order.status = "reported";
  order.result = "";
  before.filters.defectStatus = "reported";
  for (const s of [before.summary, before.periods[0]]) {
    s.archived = 0;
    s.byDefectStatus.archived = 0;
    s.byDefectStatus.reported = 1;
  }
  const query = { ...before.filters };
  const after = structuredClone(before);
  after.snapshot = "b".repeat(64);
  const defect = after.items[0].defect;
  assert.ok(defect);
  defect.version = 2;
  defect.history.push({
    version: 2,
    at,
    role: "operator",
    status: "reported",
    action: "progress",
    note: "虚构处理进展",
  });
  assert.deepEqual(before.summary, after.summary);
  let current = before;
  const stub = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    assert.equal(init.method, "GET");
    assert.equal(new Headers(init.headers).get("X-Demo-Role"), "manager");
    if (pathname.endsWith("/export")) {
      const token = searchParams.get("snapshot");
      searchParams.delete("snapshot");
      assert.deepEqual(Object.fromEntries(searchParams), query);
      const body = envelope(current.snapshot);
      return token === current.snapshot
        ? response(digest(body), "application/zip", body)
        : Response.json({ error: "快照已过期，请刷新" }, { status: 409 });
    }
    assert.ok(pathname.endsWith("/stations/DEMO/survey-reports"));
    assert.deepEqual(Object.fromEntries(searchParams), query);
    return Response.json(current);
  });
  const read = () => jsonRequest<Report>("manager", surveyPath(sid, query), signal());
  const download = (r: Report) => fetchArchive("manager", sid, query, r, signal());
  const report = await read();
  const file = await download(report);
  assert.equal(file.name, "电力云平台-航巡报告-DEMO-虚构-aaaaaaaa.zip");
  assert.equal(file.blob.size, bytes.length);
  current = after;
  await assert.rejects(download(report), { status: 409, message: "快照已过期，请刷新" });
  assert.equal(stub.mock.callCount(), 3);
  assert.deepEqual(report, before);
  assert.match((await download(await read())).name, /bbbbbbbb\.zip$/);
});

test("整份旧包配套旧摘要、仅短号一致、旧版无快照和截断尾部均不可保存", async (t) => {
  const wrongEnd = bytes.slice();
  wrongEnd[6] = 0;
  const wrongLength = bytes.slice();
  wrongLength[24] = 0;
  for (const body of [
    envelope("a".repeat(8) + "b".repeat(56)),
    envelope(""),
    bytes.slice(0, -1),
    wrongEnd,
    wrongLength,
  ]) {
    const stub = t.mock.method(globalThis, "fetch", async () => response(digest(body), "application/zip", body));
    await assert.rejects(fetchArchive("manager", sid, filters, sample(), signal()), { status: 502, message: /快照/ });
    stub.mock.restore();
  }
});

test("摘要缺失或不符、非 ZIP、站点无权和大小超限均无可保存文件", async (t) => {
  const get = () => fetchArchive("reviewer", sid, filters, sample(), signal());
  const bad = Uint8Array.of(1, 2, 3, 4);
  for (const [reply, status] of [
    [response(null), 502],
    [response(digest(bad)), 502],
    [response(digest(bytes), "text/html"), 502],
    [response(digest(bad), "application/zip", bad), 502],
    ...[403, 404, 413].map((code) => [Response.json({ error: "虚构错误" }, { status: code }), code] as const),
  ] as const) {
    const stub = t.mock.method(globalThis, "fetch", async () => reply);
    await assert.rejects(get(), { status });
    stub.mock.restore();
  }
});

test("切站或换条件取消后，迟到的合法下载也不能交付", async (t) => {
  const controller = new AbortController();
  const waiting = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async () => waiting.promise);
  const work = fetchArchive("operator", sid, filters, sample(), controller.signal);
  controller.abort();
  waiting.resolve(response());
  await assert.rejects(work, { name: "AbortError" });
});
