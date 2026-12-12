import { detailPath, photoSession } from "../src/app/dashboard/training/photo-requests";
import {
  byteLimit,
  hasPhotoList,
  type LessonDetail,
  matchesAppend,
  matchesLesson,
  type PhotoDetail,
  prepareOriginal,
  type SelectedPhoto,
  type TrainingPhoto,
} from "../src/app/dashboard/training/training-photo";
import { identityState } from "../src/lib/api";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

// 一像素虚构色块。两个 PNG 有同样的文件名和长度。
const blue = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQLNkLAAH0AUtDk1unAAAAAElFTkSuQmCC";
const red = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4LygIAAM0ASJh8rsMAAAAAElFTkSuQmCC";
const gray =
  "/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAJgABAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwA//9k=";
const name = "虚构图.PnG";
const signal = new AbortController().signal;
const file = (data: string, label = name, type = "image/png") =>
  new File([Buffer.from(data, "base64")], label, { type });
const before: PhotoDetail = {
  stationId: "S1",
  id: "virtual",
  date: "2026-11-03",
  title: "虚构培训",
  project: "虚构项目",
  owner: "虚构小组",
  attendees: 0,
  content: "虚构课件",
  assessment: "",
  status: "planned",
  version: 1,
  updatedAt: "2026-11-03T09:00:00+08:00",
  attachments: [
    { name: "虚构.svg", mime: "image/svg+xml", base64: "PHN2Zy8+" },
    { name: "虚构.pdf", mime: "application/pdf", base64: "JVBERi0=" },
  ],
  photoUploads: true,
  photos: [],
};
function appended(item: PhotoDetail, selection: SelectedPhoto[]): PhotoDetail {
  const version = item.version + 1;
  const updatedAt = `2026-11-03T10:00:0${version}+08:00`;
  const photos: TrainingPhoto[] = selection.map(({ name, mime, size, sha256 }, i) => ({
    name: name.trim(),
    mime,
    size,
    sha256,
    id: (i + item.photos.length + 1).toString(16).padStart(32, "0"),
    version,
    position: i + 1,
    uploadedAt: updatedAt,
  }));
  return { ...item, version, updatedAt, photos: [...item.photos, ...photos] };
}
const pair = () => Promise.all([blue, red].map((value) => prepareOriginal(file(value), signal)));

function original(url: string, stored: TrainingPhoto[]) {
  const index = stored.findIndex((photo) => url.endsWith(`/photos/${photo.id}`));
  assert.ok(index === 0 || index === 1);
  return new Response(Buffer.from(index === 0 ? blue : red, "base64"), { headers: { "Content-Type": "image/png" } });
}

test("原始 PNG 与 JPEG 保留文件名、字节和摘要，拒绝越界、错配和中断读取", async () => {
  for (const [data, label, mime] of [
    [blue, name, "image/png"],
    [gray, "  虚构色块.JPEG  ", "image/jpeg"],
  ]) {
    const image = await prepareOriginal(file(data, label, mime), signal);
    assert.equal(image.name, label);
    assert.equal(image.dataUrl, `data:${mime};base64,${data}`);
    assert.equal(image.sha256, createHash("sha256").update(Buffer.from(data, "base64")).digest("hex"));
  }
  for (const bad of [
    file(""),
    file(blue, "虚构.jpg"),
    file(blue, "虚构.png", "image/jpeg"),
    file(gray.slice(0, -4), "虚构.JPG", "image/jpeg"),
    file(blue, "目录/虚构.png"),
    file(blue, "C:虚构.png"),
    file(blue, "\t虚构.png"),
    file(blue, `${"图".repeat(125)}.png`),
    new File([new Uint8Array(byteLimit + 1)], name),
  ]) {
    await assert.rejects(prepareOriginal(bad, signal));
  }
  const controller = new AbortController();
  const pending = prepareOriginal(file(blue), controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});

test("旧详情仍可显示生成材料，原图需显式启用并提供合法清单", async () => {
  const legacy: LessonDetail = { ...before, photoUploads: undefined, photos: undefined };
  assert.ok(matchesLesson(legacy, before));
  assert.equal(matchesLesson(null, before), false);
  assert.equal(
    matchesLesson({ ...legacy, attachments: [undefined, legacy.attachments[1]] } as unknown as LessonDetail, before),
    false,
  );
  assert.equal(hasPhotoList(legacy), false);
  assert.equal(hasPhotoList({ ...before, photos: undefined }), false);
  assert.ok(hasPhotoList(before));
  const next = appended(before, await pair());
  for (const bad of [
    { id: next.photos[0].id },
    { position: 1 },
    { version: 7 },
    { uploadedAt: before.updatedAt },
    { name: "../虚构.png" },
    { mime: "image/jpeg" },
    { size: 0 },
    { size: byteLimit + 1 },
    { sha256: "bad" },
  ]) {
    assert.equal(
      hasPhotoList({ ...next, photos: [next.photos[0], { ...next.photos[1], ...bad } as TrainingPhoto] }),
      false,
    );
  }
});

test("按版、顺序、摘要核对同名等长图，保留往轮和文本修订，错站错课、篡改回执不通过", async () => {
  const files = await pair();
  const past = appended(before, files);
  const edited = { ...past, content: "虚构修订", version: 3, updatedAt: "2026-11-04T12:00:00+08:00" };
  const next = appended(edited, files);
  assert.ok(hasPhotoList(edited));
  assert.ok(matchesAppend(edited, files, next));
  assert.equal(matchesAppend(edited, [...files].reverse(), next), false);
  for (const bad of [
    { stationId: "S2" },
    { id: "other" },
    { version: 5 },
    { attendees: 8 },
    { content: "其它虚构课件" },
    { attachments: [] },
    { photos: next.photos.slice(1) },
    { photos: [{ ...past.photos[0], id: "f".repeat(32) }, ...next.photos.slice(1)] },
  ]) {
    assert.equal(matchesAppend(edited, files, { ...next, ...bad } as LessonDetail), false);
  }
});

test("确认只写一次，按约定上传并 GET 重读，重复确认或非运行员不能写", async (t) => {
  const calls: string[] = [];
  const files = await pair();
  const next = appended(before, files);
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push(`${options.method} ${new URL(url).pathname}`);
    if (url.includes("/photos/")) return original(url, next.photos);
    if (options.method === "POST")
      assert.deepEqual(JSON.parse(String(options.body)), {
        version: 1,
        photos: files.map(({ name, dataUrl }) => ({ name, dataUrl })),
      });
    return Response.json(next);
  });
  const batch = photoSession("operator", "S1").batch(before, files);
  const pending = batch.submit(signal);
  await assert.rejects(batch.submit(signal), { status: 409 });
  assert.deepEqual(await pending, next);
  for (const wrong of [photoSession("manager", "S1"), photoSession("reviewer", "S1"), photoSession("operator", "S2")]) {
    await assert.rejects(wrong.batch(before, files).submit(signal), { status: 403 });
  }
  for (const wrong of [[], [...files, ...files]])
    await assert.rejects(photoSession("operator", "S1").batch(before, wrong).submit(signal), { status: 400 });
  const path = `/api${detailPath(before.stationId, before.id)}`;
  assert.deepEqual(calls, [
    `POST ${path}/photos`,
    `GET ${path}`,
    ...next.photos.map((p) => `GET ${path}/photos/${p.id}`),
  ]);
});

test("丢失回执和错版回执只能只读核对，复查错站、错号、失败均不重发", async (t) => {
  const files = await pair();
  const next = appended(before, files);
  const wrongId = { ...next, photos: [{ ...next.photos[0], id: "a".repeat(32) }, next.photos[1]] };
  const mock = t.mock.method(globalThis, "fetch");
  for (const kind of ["断开", "错版", "重读错号", "重读失败", "冲突"]) {
    const session = photoSession("operator", "S1");
    const batch = session.batch(before, files);
    let writes = 0;
    let readback: LessonDetail = { ...next, stationId: "S2" };
    let reads = 0;
    mock.mock.mockImplementation(async (_url, options) => {
      if (options?.method === "POST") {
        writes++;
        if (kind === "断开") throw new TypeError("连接中断");
        if (kind === "冲突") return Response.json({ error: "版本冲突" }, { status: 409 });
        return Response.json(kind === "错版" ? before : next);
      }
      if (String(_url).includes("/photos/")) return original(String(_url), next.photos);
      reads++;
      if (reads === 1 && kind === "重读失败") return Response.json({ error: "重读失败" }, { status: 400 });
      if (reads === 1 && kind === "重读错号") return Response.json(wrongId);
      return Response.json(readback);
    });
    await assert.rejects(batch.submit(signal), kind === "断开" ? TypeError : { status: kind === "冲突" ? 409 : 502 });
    await assert.rejects(batch.submit(signal), { status: 409 });
    await assert.rejects(batch.check(signal), { status: 409 });
    readback = next;
    assert.deepEqual(await batch.check(signal), next);
    assert.equal(writes, 1);
  }
});

test("丢回执后两张新图仅交换编号时保留待核对，核对正常后只读取本轮原件", async (t) => {
  const selected = await pair();
  const prior = appended(before, selected);
  const stored = appended(prior, selected);
  const latest = stored.photos.slice(prior.photos.length);
  const altered = structuredClone(stored);
  const [a, b] = altered.photos.slice(prior.photos.length);
  [a.id, b.id] = [b.id, a.id];
  assert.ok(matchesAppend(prior, selected, altered));
  const calls: string[] = [];
  const fallback: { detail: LessonDetail; available: boolean } = { detail: altered, available: true };
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push(String(options.method));
    if (options.method === "POST") throw new TypeError("虚构断线");
    if (!url.includes("/photos/")) return Response.json(fallback.detail);
    if (!fallback.available) return Response.json({ error: "原图暂不可读" }, { status: 503 });
    return original(url, latest);
  });
  const batch = photoSession("operator", "S1").batch(prior, selected);
  await assert.rejects(batch.submit(signal), TypeError);
  await assert.rejects(batch.check(signal), /原图摘要/);
  await assert.rejects(batch.submit(signal), { status: 409 });
  fallback.detail = stored;
  fallback.available = false;
  await assert.rejects(batch.check(signal), { status: 503 });
  fallback.available = true;
  assert.deepEqual(await batch.check(signal), stored);
  assert.deepEqual(calls, ["POST", "GET", "GET", "GET", "GET", "GET", "GET", "GET"]);
});

test("初次回执错号时自动重读拦截，手工核对不再受错误回执影响", async (t) => {
  const selected = await pair();
  const prior = appended(before, selected);
  const stored = appended(prior, selected);
  const latest = stored.photos.slice(prior.photos.length);
  const altered = structuredClone(stored);
  const [a, b] = altered.photos.slice(prior.photos.length);
  [a.id, b.id] = [b.id, a.id];
  const calls: string[] = [];
  let detail = stored;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push(String(options.method));
    if (options.method === "POST") return Response.json(altered);
    if (!url.includes("/photos/")) return Response.json(detail);
    return original(url, latest);
  });
  const batch = photoSession("operator", "S1").batch(prior, selected);
  await assert.rejects(batch.submit(signal), { status: 502 });
  assert.deepEqual(calls, ["POST", "GET"]);
  detail = altered;
  await assert.rejects(batch.check(signal), /原图摘要/);
  detail = { ...stored, stationId: "S2" };
  await assert.rejects(batch.check(signal), { status: 409 });
  detail = stored;
  assert.deepEqual(await batch.check(signal), stored);
  await assert.rejects(batch.submit(signal), { status: 409 });
  assert.deepEqual(calls, ["POST", "GET", "GET", "GET", "GET", "GET", "GET", "GET"]);
});

test("回执和详情一致但第二个编号读到的原件不符，仍只能只读重核", async (t) => {
  const selected = await pair();
  const stored = appended(before, selected);
  let writes = 0;
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (options.method === "POST") writes++;
    if (!url.includes("/photos/")) return Response.json(stored);
    if (++reads === 2) return new Response(Buffer.from(blue, "base64"), { headers: { "Content-Type": "image/png" } });
    return original(url, stored.photos);
  });
  const batch = photoSession("operator", "S1").batch(before, selected);
  await assert.rejects(batch.submit(signal), { status: 502 });
  await assert.rejects(batch.submit(signal), { status: 409 });
  assert.deepEqual(await batch.check(signal), stored);
  assert.equal(writes, 1);
  assert.equal(reads, 4);
});

test("按站点、记录与图号取原件，拒绝错内容、长度、格式、传输摘要和登录切换", async (t) => {
  const item = appended(before, await pair());
  const photo = item.photos[0];
  const session = photoSession("reviewer", "S1");
  const mock = t.mock.method(globalThis, "fetch");
  const response = (raw = blue, mime = "image/png", headers = {}) =>
    new Response(Buffer.from(raw, "base64"), { headers: { "Content-Type": mime, ...headers } });
  mock.mock.mockImplementation(async (url) => {
    assert.ok(String(url).endsWith(`/stations/S1/training/records/virtual/photos/${photo.id}`));
    return response();
  });
  const blob = await session.read(item, photo, signal);
  assert.equal(Buffer.from(await blob.arrayBuffer()).toString("base64"), blue);
  await assert.rejects(session.read(item, { ...photo, id: "a".repeat(32) }, signal), { status: 404 });
  assert.equal(mock.mock.calls.length, 1);
  for (const invalid of [
    response(red),
    response(blue.slice(0, -4)),
    response(blue, "image/jpeg"),
    response(blue, "image/png", { "Content-Digest": "bad" }),
  ]) {
    mock.mock.mockImplementation(async () => invalid);
    await assert.rejects(session.read(item, photo, signal));
  }
  mock.mock.mockImplementation(async () => response());
  const pending = session.read(item, photo, signal);
  t.mock.method(identityState, "getState", () => ({ account: {} }));
  await assert.rejects(pending, { status: 403 });
  assert.equal(session.current(signal), false);
});
