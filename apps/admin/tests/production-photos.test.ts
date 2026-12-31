import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  changeTask,
  hasTaskFlow,
  hasTaskHistory,
  type ProductionTask,
  reviewTasks,
} from "../src/app/dashboard/production/production";
import {
  type ProductionPhoto,
  photoIssue,
  readProductionPhoto,
  retainsPhotos,
  validPhotoGroup,
} from "../src/app/dashboard/production/production-photos";
import { PhotoToggle, SubmissionPhotos } from "../src/app/dashboard/production/production-photos-view";
import { checkTaskReceipt } from "../src/app/dashboard/production/task-dialog";
import { identityState } from "../src/lib/api";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

// 两张同名等长、内容不同的虚构单色图及一张灰色 JPEG。
const blue = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQLNkLAAH0AUtDk1unAAAAAElFTkSuQmCC",
  "base64",
);
const red = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4LygIAAM0ASJh8rsMAAAAAElFTkSuQmCC",
  "base64",
);
const gray = Buffer.from(
  "/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAJgABAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwA//9k=",
  "base64",
);
function ref(id: string, bytes: Buffer, mime: ProductionPhoto["mime"] = "image/png"): ProductionPhoto {
  return {
    id: id.repeat(32),
    mime,
    name: "虚构色块",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}
const a = ref("a", blue);
const b = ref("b", red);
const c = ref("c", gray, "image/jpeg");
const assign = { action: "assign", role: "operator", note: "虚构任务", at: "2026-11-01T08:00:00+08:00" } as const;
const submit = { ...assign, action: "submit", itemResults: { summary: "虚构结果" } } as const;
const back = { ...assign, action: "return", role: "reviewer", note: "补充虚构说明" } as const;
const archive = { ...back, action: "archive", note: "" } as const;
const decision = { action: "archive", note: "" } as const;
function task(...rounds: (ProductionPhoto[] | undefined)[]): ProductionTask {
  const history: ProductionTask["history"] = [assign];
  for (const photos of rounds) {
    if (history.length > 1) history.push(back);
    history.push(photos === undefined ? submit : { ...submit, photos });
  }
  return {
    stationId: "S1",
    id: "sample",
    title: "虚构结果",
    category: "虚构",
    cycle: "月",
    planId: "plan",
    planName: "虚构方案",
    startDate: "2026-11-01",
    endDate: "2026-11-30",
    items: [{ id: "summary", label: "虚构结果", type: "text" }],
    itemResults: submit.itemResults,
    result: submit.note,
    history,
    version: history.length,
    status: "submitted",
  };
}
const current = task([a, b], [b, c]);
const signal = new AbortController().signal;
const response = (data: Buffer, mime = "image/png", digest = createHash("sha256").update(data).digest("base64")) =>
  new Response(new Uint8Array(data), { headers: { "Content-Type": mime, "Content-Digest": `sha-256=:${digest}:` } });

test("旧工单、退回重提及最后一次无图，按版核对顺序和复用范围", () => {
  for (const record of [task(undefined), current, task([a, b], [b, a, c], [a], undefined)])
    assert.ok(hasTaskHistory(record));
  assert.ok(retainsPhotos(task([a, b]), current));
  assert.equal(retainsPhotos(task([b, a]), current), false);
  const received: ProductionTask = {
    ...current,
    status: "archived",
    version: 5,
    history: [...current.history, archive],
  };
  assert.equal(checkTaskReceipt(current, received, "archive"), received);
  const prior: ProductionTask = { ...current, status: "returned", version: 3, history: current.history.slice(0, 3) };
  assert.throws(() => checkTaskReceipt(prior, current, "submit"), { status: 502 });
  const textOnly = task([a, b], undefined);
  assert.equal(checkTaskReceipt(prior, textOnly, "submit"), textOnly);
  for (const other of [task([b, a], [b, c]), task(undefined, [b, c]), task([a, b], [c, b])]) {
    assert.throws(() => checkTaskReceipt(current, { ...received, history: [...other.history, archive] }, "archive"), {
      status: 502,
    });
  }
  for (const record of [
    task([a, b], [c], [a]),
    task([a], undefined, [a]),
    task([a], [{ ...a, name: "虚构改名" }]),
    task([a], [{ ...a, sha256: b.sha256 }]),
    task([a, a]),
    task([]),
    { ...current, photosUnavailable: true },
    { ...current, history: [{ ...assign, photos: [a] }, ...current.history.slice(1)] },
  ]) {
    assert.ok(hasTaskFlow(record));
    assert.ok(photoIssue(record));
    assert.equal(hasTaskHistory(record), false);
    assert.throws(() => changeTask(signal, "reviewer", record, decision), { status: 409 });
    assert.throws(() => reviewTasks(signal, "reviewer", "S1", [current, record], decision), { status: 409 });
  }
});

test("图片引用必须包含原始摘要、大小、类型和可展示名称", () => {
  assert.ok(validPhotoGroup([{ ...a, name: "图".repeat(100), size: 524288 }, b, c]));
  for (const bad of [
    { id: "../1" },
    { name: "图".repeat(101) },
    { name: "a/b" },
    { name: "\n虚构.png" },
    { name: ".." },
    { mime: "text/html" },
    { sha256: "a".repeat(63) },
    { size: 0 },
    { size: 524289 },
    { dataUrl: "虚构" },
  ]) {
    assert.equal(validPhotoGroup([{ ...a, ...bad } as ProductionPhoto]), false);
  }
  for (const photos of [null, [null], [a, b, c, { ...a, id: "d".repeat(32) }]])
    assert.equal(validPhotoGroup(photos as ProductionPhoto[]), false);
});

test("原图按钮核对时保留键盘入口，展开后显示同一张图的收起动作", () => {
  const name = "V2 第 1 张 · 虚构色块";
  const render = (busy: boolean, expanded: boolean) =>
    renderToStaticMarkup(
      createElement(PhotoToggle, { name, busy, expanded, disabled: false, issue: "", open: () => undefined }),
    );

  const checking = render(true, false);
  assert.match(checking, /aria-busy="true"/);
  assert.match(checking, /aria-disabled="true"/);
  assert.doesNotMatch(checking, /<button[^>]*\sdisabled(?:=|\s|>)/);
  assert.ok(checking.includes(`aria-label="正在核对 · ${name}"`));

  const opened = render(false, true);
  assert.match(opened, /aria-expanded="true"/);
  assert.match(opened, /aria-busy="false"/);
  assert.ok(opened.includes(`aria-label="收起原图 · ${name}"`));
});

test("按轮静态渲染，重名保留图号与摘要，未附图、原件失效和异常引用均不提供预览", () => {
  const html = (record: ProductionTask, version: number) =>
    renderToStaticMarkup(
      createElement(SubmissionPhotos, {
        version,
        round: version / 2,
        previous: record.history[version - 3]?.photos,
        task: record,
        role: "manager",
        stationId: "S1",
        disabled: false,
        unavailable: !!photoIssue(record),
        block: () => assert.fail("只读展示"),
      }),
    );
  const first = html(current, 2);
  assert.match(first, /第 1 次提交/);
  assert.ok(first.indexOf(a.id) < first.indexOf(b.id) && first.includes(a.sha256) && first.includes(b.sha256));
  assert.doesNotMatch(first, /<img|<a |沿用/);
  const second = html(current, 4);
  assert.match(second, /第 2 次提交/);
  assert.match(second, /沿用上次提交/);
  assert.ok(second.includes(c.id) && !second.includes(a.id) && second.includes("V4 第 2 张"));
  assert.match(html(task([a], undefined), 4), /未附图/);
  for (const invalid of [{ ...current, photosUnavailable: true }, task([a, a])])
    assert.doesNotMatch(html(invalid, 2), /<button|<img|<a /);
});

test("按本站、工单、版本及张次读取正确的原件，拒绝错站、错版、错长度、错格式、错摘要", async (t) => {
  const mock = t.mock.method(globalThis, "fetch");
  const read = (v = 2, index = 1, station = "S1") => readProductionPhoto(signal, "manager", station, current, v, index);
  await assert.rejects(read(2, 1, "S2"), { status: 403 });
  await assert.rejects(read(3), { status: 409 });
  await assert.rejects(read(4, 3), { status: 409 });
  assert.equal(mock.mock.calls.length, 0);
  mock.mock.mockImplementation(async (url) => {
    assert.ok(String(url).endsWith(`/stations/S1/production/tasks/sample/photos/${c.id}`));
    return response(gray, c.mime);
  });
  assert.deepEqual(Buffer.from(await (await read(4, 2)).arrayBuffer()), gray);
  for (const invalid of [
    response(red),
    response(blue.subarray(1)),
    response(blue, "image/jpeg"),
    response(blue, "image/png", "bad"),
    response(Buffer.alloc(a.size)),
    Response.json({ error: "虚构缺图" }, { status: 404 }),
  ]) {
    mock.mock.mockImplementation(async () => invalid);
    await assert.rejects(read());
  }
});

test("审核核对每轮原件，同单相同图只读一次，不跨单去重，旧单直接提交", async (t) => {
  const calls: string[] = [];
  const images = new Map([
    [a.id, responseOf(blue)],
    [b.id, responseOf(red)],
    [c.id, responseOf(gray, c.mime)],
  ]);
  function responseOf(bytes: Buffer, mime?: string) {
    return () => response(bytes, mime);
  }
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push(`${init.method} ${path}`);
    if (init.method === "POST") return Response.json({});
    const make = images.get(path.split("/").at(-1) ?? "");
    assert.ok(make);
    return make();
  });
  await reviewTasks(signal, "reviewer", "S1", [current, { ...task([a]), id: "other" }], decision);
  const prefix = "/api/stations/S1/production";
  assert.deepEqual(calls, [
    ...[a, b, c].map((p) => `GET ${prefix}/tasks/sample/photos/${p.id}`),
    `GET ${prefix}/tasks/other/photos/${a.id}`,
    `POST ${prefix}/review`,
  ]);
  calls.length = 0;
  await changeTask(signal, "reviewer", task(undefined), decision);
  assert.deepEqual(calls, [`POST ${prefix}/tasks/sample/actions`]);
});

test("首轮损坏即使本轮无图也不能退回或归档，混批不发送，越权不读图", async (t) => {
  const record = task([a], undefined);
  const fetchMock = t.mock.method(globalThis, "fetch", async () => response(red));
  await assert.rejects(reviewTasks(signal, "reviewer", "S1", [{ ...record, stationId: "S2" }], decision), {
    status: 403,
  });
  await assert.rejects(changeTask(signal, "manager", record, decision), { status: 403 });
  assert.equal(fetchMock.mock.calls.length, 0);
  for (const action of ["archive", "return"] as const) {
    const review = { action, note: "虚构意见" };
    await assert.rejects(changeTask(signal, "reviewer", record, review), /V2 第 1 张.*摘要.*未发送审核/);
    await assert.rejects(reviewTasks(signal, "reviewer", "S1", [task(undefined), record], review), /未发送审核/);
  }
  assert.equal(fetchMock.mock.calls.length, 4);
  assert.ok(fetchMock.mock.calls.every((call) => call.arguments[1]?.method === "GET"));
});

test("切换时取消、账户替换及并发版本冲突均不能误报完成", async (t) => {
  const record = task([a]);
  const mock = t.mock.method(globalThis, "fetch");
  const controller = new AbortController();
  mock.mock.mockImplementation(async () => {
    controller.abort();
    return response(blue);
  });
  await assert.rejects(changeTask(controller.signal, "reviewer", record, decision), { name: "AbortError" });
  let writes = 0;
  mock.mock.mockImplementation(async (_url, init) => {
    if (init?.method !== "POST") return response(blue);
    writes++;
    return Response.json({ error: "版本已更新" }, { status: 409 });
  });
  await assert.rejects(changeTask(signal, "reviewer", record, decision), { status: 409 });
  const pending = changeTask(signal, "reviewer", record, decision);
  t.mock.method(identityState, "getState", () => ({ account: {} }));
  await assert.rejects(pending, /未发送审核/);
  assert.equal(writes, 1);
});
