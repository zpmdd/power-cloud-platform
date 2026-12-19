import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { associatedSurvey } from "../src/app/dashboard/defects/survey-gallery";
import { CaseList, History } from "../src/app/dashboard/devices/_imagery/imagery";
import {
  move,
  objectUrls,
  originals,
  position,
  type Selected,
  selectImage,
} from "../src/app/dashboard/devices/_imagery/photos";
import {
  type Case,
  can,
  type Overview,
  type Scope,
  type Step,
  validOverview,
} from "../src/app/dashboard/devices/_imagery/records";
import { confirmed, type Draft, prepare, recheck, submit } from "../src/app/dashboard/devices/_imagery/submission";
import { Gallery, Target } from "../src/app/dashboard/devices/_imagery/viewer";
import { ApiError } from "../src/lib/api";
import assert from "node:assert/strict";
import test from "node:test";

const id = (n: number) => n.toString(16).padStart(32, "0");
const operator: Scope = { role: "operator", stationId: "S1", actorId: null };
const reviewer: Scope = { ...operator, role: "reviewer" };
const manager: Scope = { ...operator, role: "manager" };
const data: Overview = {
  stationId: "S1",
  simulation: true,
  notice: "本站虚构演练",
  tasks: [
    { id: id(1), code: "A", name: "虚构首批" },
    { id: id(2), code: "B", name: "虚构复检" },
  ],
  devices: [{ id: "S1-D1", name: "虚构逆变器", type: "逆变器" }],
  categories: [{ id: "DEMO", name: "虚构类别", deviceType: "逆变器", version: 2 }],
  items: [],
};
const image = (n: number): Selected => ({
  mime: "image/png",
  size: 23,
  sha256: n.toString(16).padStart(64, "0"),
  name: "虚构同名.png",
  dataUrl: `data:image/png;base64,${n}`,
});
const draft: Draft = {
  deviceId: "S1-D1",
  taskId: id(1),
  photos: { visible: image(1), thermal: image(2) },
  finding: "abnormal",
  point: { x: 410, y: 520 },
  note: "  虚构说明  ",
  categoryId: "DEMO",
  categoryVersion: 2,
};
function ref(n: number) {
  const { name, size, mime, sha256 } = image(n);
  return { id: id(100 + n), name, size, mime, sha256 };
}
function common(version: number, review = false) {
  return {
    version,
    role: review ? ("reviewer" as const) : ("operator" as const),
    actorId: null,
    requestId: `sample-${version}`,
    at: "2026-01-01T10:00:00+08:00",
  };
}
const compare = {
  action: "compare",
  finding: "abnormal",
  categoryId: "DEMO",
  categoryName: "虚构类别",
  categoryVersion: 2,
  x: 410,
  y: 520,
  note: "虚构说明",
} as const;
const history: Step[] = [
  { ...common(1), action: "capture", taskId: id(1), deviceId: "S1-D1", visible: ref(1), thermal: ref(2) },
  { ...common(2), action: "interpret", finding: "abnormal", x: 240, y: 640, note: "首判说明" },
  { ...common(3), action: "recapture", taskId: id(2), deviceId: "S1-D1", visible: ref(3), thermal: ref(4) },
  { ...common(4), ...compare },
  { ...common(5, true), action: "return", note: "请核对标记" },
  { ...common(6), ...compare, x: 412 },
  { ...common(7, true), action: "approve", note: "虚构复核" },
];
function row(version: number): Case {
  const states: Case["status"][] = [
    "pending",
    "interpreted",
    "paired",
    "submitted",
    "returned",
    "submitted",
    "approved",
  ];
  const actions: Case["allowedActions"][] = [
    ["interpret"],
    ["recapture"],
    ["compare"],
    ["return", "approve"],
    ["compare"],
    ["return", "approve"],
    [],
  ];
  return {
    stationId: "S1",
    simulation: true,
    id: id(7),
    deviceId: "S1-D1",
    taskId: id(1),
    version,
    status: states[version - 1],
    history: structuredClone(history.slice(0, version)),
    allowedActions: actions[version - 1],
    defectId: version === 7 ? id(9) : null,
  };
}
const fresh = () => new AbortController().signal;

test("计划已改版也按原任务设备清单核对首批、复检和历史", () => {
  const first = { ...data.tasks[0], deviceIds: ["S1-D1", "S1-D3"] };
  const other = { ...data.tasks[1], deviceIds: ["S1-D2"] };
  const scoped = { ...data, tasks: [first, other] };
  assert.ok(validOverview(scoped, "S1"));
  assert.ok(prepare(operator, scoped, undefined, "capture", draft));
  assert.throws(() => prepare(operator, scoped, undefined, "capture", { ...draft, taskId: other.id }), /任务登记时/);
  assert.throws(() => prepare(operator, scoped, row(2), "recapture", { ...draft, taskId: other.id }), /任务登记时/);
  assert.equal(validOverview({ ...scoped, items: [row(7)] }, "S1"), false);
  for (const ids of [[], ["S2-D1"], ["S1-D1", "S1-D1"]]) {
    assert.equal(validOverview({ ...data, tasks: [{ ...first, deviceIds: ids }] }, "S1"), false);
  }
});

test("缺陷回看仅接受本站本设备已复核的唯一关联单，菜单不可见时不显示跳转", () => {
  const saved = row(7);
  const context = { ...data, items: [saved] };
  const order = { stationId: data.stationId, deviceId: saved.deviceId, id: id(9), imageryId: saved.id };
  assert.equal(associatedSurvey(context, order), saved);
  for (const changed of [{ stationId: "S2" }, { deviceId: "S1-D2" }, { id: id(8) }, { imageryId: id(8) }]) {
    assert.equal(associatedSurvey(context, { ...order, ...changed }), undefined);
  }
  for (const items of [[], [row(6)], [saved, saved]]) {
    assert.equal(associatedSurvey({ ...data, items }, order), undefined);
  }
  assert.doesNotMatch(renderToStaticMarkup(createElement(History, { row: saved, data: context })), /查看缺陷单/);
});

test("按任务、设备和顺序登记双图，复检可改任务，拒绝异设备与跨批复用", () => {
  const first = prepare(operator, data, undefined, "capture", draft);
  assert.equal(first.path, "/stations/S1/imagery");
  assert.deepEqual(Object.keys(first.body).sort(), ["deviceId", "requestId", "taskId", "thermal", "visible"]);
  assert.deepEqual(first.body.visible, { name: "虚构同名.png", dataUrl: draft.photos.visible?.dataUrl });
  assert.throws(() => prepare(operator, { ...data, items: [row(1)] }, undefined, "capture", draft), /已有首批/);
  assert.throws(() => prepare(operator, data, undefined, "capture", { ...draft, taskId: id(81) }), /任务/);
  const second = { ...draft, taskId: id(2), photos: { visible: image(3), thermal: image(4) } };
  const next = prepare(operator, data, row(2), "recapture", second);
  assert.equal(next.path, `/stations/S1/imagery/${id(7)}/recapture`);
  assert.equal(next.body.version, 2);
  assert.equal(next.body.taskId, id(2));
  assert.equal(next.body.deviceId, draft.deviceId);
  assert.notEqual(next.requestId, first.requestId);
  assert.throws(() => prepare(operator, data, row(2), "recapture", draft), /不同内容/);
  assert.throws(() => prepare(operator, data, row(2), "recapture", { ...second, deviceId: "S2-D1" }), /设备/);
});

test("按角色和身份隔离，操作只交本步字段，类别只附给异常比对", () => {
  assert.equal(can(manager, "capture"), false);
  assert.equal(can(manager, "approve", row(4)), false);
  assert.equal(can({ ...operator, actorId: undefined }, "capture"), false);
  assert.equal(can(operator, "interpret", { ...row(1), allowedActions: [] }), false);
  assert.equal(can({ ...operator, stationId: "S2" }, "interpret", row(1)), false);
  const local = row(4);
  for (const s of local.history) s.actorId = id(44);
  assert.equal(can({ ...reviewer, actorId: id(44) }, "approve", local), false);
  assert.equal(can({ ...reviewer, actorId: id(45) }, "approve", local), true);
  assert.equal(can(reviewer, "approve", local), false);
  assert.throws(() => prepare(reviewer, data, row(3), "compare", draft), /身份/);
  const initial = prepare(operator, data, row(1), "interpret", draft);
  assert.deepEqual(initial.body, {
    version: 1,
    requestId: initial.requestId,
    action: "interpret",
    note: "虚构说明",
    finding: "abnormal",
    x: 410,
    y: 520,
  });
  assert.throws(() => prepare(operator, data, row(1), "interpret", { ...draft, point: undefined }), /标记/);
  assert.throws(() => prepare(operator, data, row(3), "compare", { ...draft, categoryVersion: 1 }), /类别/);
  assert.throws(
    () =>
      prepare(
        operator,
        { ...data, categories: [{ ...data.categories[0], deviceType: "主变" }] },
        row(3),
        "compare",
        draft,
      ),
    /类别/,
  );
  assert.throws(() => prepare(reviewer, data, row(6), "approve", { ...draft, note: " " }), /说明/);
  const revised = prepare(operator, data, row(5), "compare", draft);
  assert.equal(revised.body.categoryVersion, 2);
  assert.equal(revised.body.categoryId, "DEMO");
  assert.equal(revised.body.version, 5);
  assert.equal("categoryName" in revised.body, false);
  assert.equal("categoryId" in prepare(operator, data, row(5), "compare", { ...draft, finding: "clear" }).body, false);
  for (const action of ["return", "approve"] as const) {
    const request = prepare(reviewer, data, row(6), action, draft);
    assert.deepEqual(request.body, { requestId: request.requestId, action, note: "虚构说明", version: 6 });
  }
});

test("双通道图按实际显示区域同步，键盘微调与边界截断", () => {
  const box = { left: 70, top: 180, width: 520, height: 260 };
  assert.deepEqual(position(200, 375, box), { x: 250, y: 750 });
  assert.deepEqual(position(65, 450, box), { x: 0, y: 1000 });
  assert.deepEqual(move({ x: 999, y: 1 }, "ArrowRight", 10), { x: 1000, y: 1 });
  assert.deepEqual(move({ x: 2, y: 0 }, "ArrowUp", 1), { x: 2, y: 0 });
  assert.deepEqual(move({ x: 12, y: 40 }, "ArrowLeft", 1), { x: 11, y: 40 });
  assert.equal(move({ x: 1, y: 2 }, "Tab", 1), undefined);
  const html = renderToStaticMarkup(
    createElement(Target, { label: "虚构图", url: "blob:sample", point: draft.point, change: () => undefined }),
  );
  assert.match(html, /方向键微调/);
  assert.match(html, /left:41%;top:52%/);
});

test("拒绝异站、错版本、重复照片、缺陷关联异常，管理者可看完整更正历史及单号", () => {
  const item = row(7);
  const report = { ...data, items: [item] };
  assert.ok(validOverview(report, "S1"));
  assert.equal(validOverview(report, "S2"), false);
  for (const wrong of [
    { ...item, defectId: null },
    { ...item, version: 8 },
    { ...item, stationId: "S2" },
    { ...item, allowedActions: ["approve" as const] },
  ])
    assert.equal(validOverview({ ...data, items: [wrong] }, "S1"), false);
  const bad = row(3);
  Object.assign(bad.history[2], { visible: ref(2) });
  assert.equal(validOverview({ ...data, items: [bad] }, "S1"), false);
  const text = renderToStaticMarkup(createElement(History, { row: item, data }));
  assert.match(text, /请核对标记/);
  assert.match(text, /412, 520/);
  assert.ok(text.includes(id(9)) && text.includes("复制单号"));
  const list = (scope: Scope) =>
    renderToStaticMarkup(createElement(CaseList, { data: { ...data, items: [row(3)] }, scope, open: () => undefined }));
  assert.doesNotMatch(list(manager), /办理|登记首批影像/);
  assert.match(list(operator), /办理/);
  assert.match(
    renderToStaticMarkup(
      createElement(CaseList, { data: { ...data, tasks: [] }, scope: operator, open: () => undefined }),
    ),
    /暂无已完成任务/,
  );
});

test("同号重放命中原历史步骤，不接受更改过的身份、标记或旧历史", () => {
  const request = prepare(operator, data, row(3), "compare", draft);
  const current = row(7);
  current.history[3].requestId = request.requestId;
  assert.ok(confirmed(request, current));
  for (const patch of [
    { x: 411 },
    { actorId: id(66) },
    { categoryVersion: 1 },
    { categoryName: "其他类别" },
    { note: "其他说明" },
    { requestId: "other" },
  ]) {
    const bad = structuredClone(current);
    Object.assign(bad.history[3], patch);
    assert.equal(confirmed(request, bad), false);
  }
  for (const h of [0, 1, 2]) {
    const bad = structuredClone(current);
    bad.history[h].requestId = "another-id";
    assert.equal(confirmed(request, bad), false);
  }
});

test("首次回执拿到图号后，重读失败或图号变化不算成功", async (t) => {
  const request = prepare(operator, data, undefined, "capture", draft);
  const captured = row(1);
  captured.history[0].requestId = request.requestId;
  const changed = structuredClone(captured);
  Object.assign(changed.history[0], { thermal: { ...ref(2), id: id(552) } });
  let reads = 0;
  let receipt: Case | undefined;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.ok(url.endsWith("/stations/S1/imagery"));
    if (options.method === "POST") {
      assert.deepEqual(JSON.parse(String(options.body)), request.body);
      return Response.json(captured);
    }
    reads++;
    if (reads === 1) throw new Error("中断");
    return Response.json({ ...data, items: [reads === 2 ? changed : captured] });
  });
  await assert.rejects(
    submit(request, fresh(), (r) => {
      receipt = r;
    }),
    /未|暂时/,
  );
  assert.deepEqual(receipt, captured);
  await assert.rejects(recheck({ ...request, receipt }, fresh()), /不符/);
  assert.deepEqual((await recheck({ ...request, receipt }, fresh())).saved, captured);
  const mismatch = structuredClone(captured);
  Object.assign(mismatch.history[0], { visible: ref(3) });
  assert.equal(confirmed(request, mismatch), false);
});

test("复核响应丢失后只读找回同一单，原号重放可核实，异站与版本争用可识别", async (t) => {
  const request = prepare(reviewer, data, row(6), "approve", { ...draft, note: "虚构复核" });
  const final = row(7);
  final.history[6].requestId = request.requestId;
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(new Headers(options.headers).get("X-Demo-Role"), "reviewer");
    if (options.method === "POST") {
      assert.ok(url.endsWith(`/imagery/${id(7)}/actions`));
      assert.equal(JSON.parse(String(options.body)).requestId, request.requestId);
      writes++;
      if (writes === 1) throw new Error("接收中断");
      if (writes === 3) return Response.json({ ...final, stationId: "S2" });
      if (writes === 4) return Response.json({ error: "记录已变更" }, { status: 409 });
      return Response.json(final);
    }
    return Response.json({ ...data, items: [writes === 4 ? row(7) : final] });
  });
  await assert.rejects(submit(request, fresh()), /中断/);
  assert.deepEqual((await recheck(request, fresh())).saved, final);
  assert.equal(writes, 1);
  assert.equal((await submit(request, fresh())).saved?.defectId, final.defectId);
  await assert.rejects(submit(request, fresh()), /回执/);
  await assert.rejects(submit(request, fresh()), (e) => e instanceof ApiError && e.status === 409);
  await assert.rejects(recheck(request, fresh()), /记录已变化/);
});

test("原图校验长度与摘要，切换时撤销 URL 和未完成读取", async (t) => {
  const item = row(1);
  const bytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQ1GUEAACSAEBl5PsoAAAAAElFTkSuQmCC",
    "base64",
  );
  const other = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQ1GUCAACTAEHFeEKUAAAAAElFTkSuQmCC",
    "base64",
  );
  const second = await selectImage(new File([Uint8Array.from(other)], "虚构红外.png", { type: "image/png" }), fresh());
  const selected = await selectImage(new File([Uint8Array.from(bytes)], "虚构图.png", { type: "image/png" }), fresh());
  assert.equal(selected.dataUrl, `data:image/png;base64,${bytes.toString("base64")}`);
  const first = item.history[0];
  assert.ok("visible" in first);
  const { size, mime, sha256 } = selected;
  Object.assign(first.visible, { size, mime, sha256 });
  Object.assign(first.thermal, { size: second.size, mime, sha256: second.sha256 });
  assert.ok(validOverview({ ...data, items: [item] }, "S1"));
  let result = bytes;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.ok(url.includes(`/stations/S1/imagery/${item.id}/photos/`));
    return new Response(Uint8Array.from(url.endsWith(first.thermal.id) ? other : result), {
      headers: { "Content-Type": "image/png" },
    });
  });
  const ctl = new AbortController();
  const urls = objectUrls(await originals(operator, item, ctl.signal), ctl.signal);
  assert.equal(urls.size, 2);
  const release = t.mock.method(URL, "revokeObjectURL");
  ctl.abort();
  assert.equal(release.mock.callCount(), 2);
  await assert.rejects(originals(operator, item, ctl.signal), { name: "AbortError" });
  for (const bad of [other, bytes.subarray(0, 40)]) {
    result = bad;
    await assert.rejects(originals(operator, item, fresh()), /长度或摘要/);
  }
  await assert.rejects(originals({ ...operator, stationId: "S2" }, item, fresh()), /本站/);
  await assert.rejects(selectImage(new File([new Uint8Array(524289)], "虚构.png"), fresh()), /512/);
  await assert.rejects(selectImage(new File(["sample"], "a/b.png"), fresh()), /文件名/);
});

test("只读证据保留初判和最新复检位置，两种通道各对齐一次", () => {
  const final = row(7);
  const evidence = { ...data, items: [final], categories: [] };
  assert.ok(validOverview(evidence, "S1"));
  const urls = new Map([1, 2, 3, 4].map((n) => [ref(n).id, `blob:sample-${n}`]));
  const images = { urls, reload: () => undefined, error: undefined };
  const html = renderToStaticMarkup(createElement(Gallery, { row: final, data: evidence, images }));
  assert.doesNotMatch(html, /方向键微调|请在任一图/);
  assert.equal(html.match(/下载原图/g)?.length, 4);
  assert.equal(html.match(/left:24%;top:64%/g)?.length, 2);
  assert.equal(html.match(/left:41\.2%;top:52%/g)?.length, 2);
  const editable = renderToStaticMarkup(
    createElement(Gallery, { row: row(5), data, images, point: { x: 23, y: 979 }, change: () => undefined }),
  );
  assert.equal(editable.match(/aria-label="复检批[^"]*方向键微调/g)?.length, 2);
  assert.equal(editable.match(/left:24%;top:64%/g)?.length, 2);
  assert.equal(editable.match(/left:2\.3%;top:97\.9%/g)?.length, 2);
});
