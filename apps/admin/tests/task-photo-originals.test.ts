import {
  latestPhotos,
  photoReceiptMatches,
  retainsPhotos,
  submissionPhotosMatch,
  validPhotoGroup,
} from "../src/app/dashboard/tasks/_components/photo-checks";
import { readTaskPhoto } from "../src/app/dashboard/tasks/_components/photo-originals";
import { PendingReceipt, taskAction } from "../src/app/dashboard/tasks/_components/task-action";
import { taskIssue } from "../src/app/dashboard/tasks/_components/task-history";
import { identityState } from "../src/lib/api";
import type { PhotoRef, Task } from "../src/lib/power";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

// 两张等长、同名的虚构色块。响应摘要按实际返回内容计算，与提交摘要独立。
const blue = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQLNkLAAH0AUtDk1unAAAAAElFTkSuQmCC",
  "base64",
);
const red = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4LygIAAM0ASJh8rsMAAAAAElFTkSuQmCC",
  "base64",
);
const digest = (bytes: Buffer) => createHash("sha256").update(bytes);
const image = (bytes: Buffer, mime = "image/png", header = digest(bytes).digest("base64")) =>
  new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": mime, ...(header && { "Content-Digest": `sha-256=:${header}:` }) },
  });
const old: PhotoRef = { id: "old", name: "虚构样例.png", mime: "image/png", size: blue.length };
const a = { ...old, id: "a", sha256: digest(blue).digest("hex") };
const b = { ...old, id: "b", sha256: digest(red).digest("hex") };
const fresh = { name: old.name, size: red.length, dataUrl: `data:image/png;base64,${red.toString("base64")}` };
const at = "2027-03-01T08:00:00+08:00";
const assign = { action: "assign", role: "operator", note: "虚构派单", at } as const;
const submit = { ...assign, action: "submit", note: "虚构结果" } as const;
const back = { ...assign, action: "return", role: "reviewer", note: "补充虚构说明" } as const;
const signal = new AbortController().signal;
function task(...rounds: (PhotoRef[] | undefined)[]): Task {
  const history: Task["history"] = [assign];
  for (const photos of rounds) {
    if (history.length > 1) history.push(back);
    history.push({ ...submit, photos });
  }
  return {
    stationId: "S1",
    id: "sample",
    title: "虚构任务",
    planId: "plan",
    version: history.length,
    status: "submitted",
    result: submit.note,
    history,
    photos: rounds.at(-1),
  };
}
function returned(...photos: PhotoRef[]): Task {
  const initial = task(photos);
  return { ...initial, version: 3, status: "returned", history: [...initial.history, back] };
}
function send(before: Task, photos: (PhotoRef | typeof fresh)[], readOnly = false, lifetime = signal) {
  return taskAction(
    lifetime,
    "operator",
    "S1",
    before,
    { action: "submit", note: submit.note, answers: [], photos },
    readOnly,
  );
}

test("旧四字段可单处留存，带摘要的两处引用须逐位一致，沿用不能隔轮、改名或增删摘要", () => {
  const historyOnly = { ...task([old]), photos: undefined };
  const topOnly = { ...task(undefined), photos: [old] };
  for (const record of [historyOnly, topOnly, task([a, old], [old, b, a]), task([a], []), task(undefined)]) {
    assert.equal(taskIssue(record), undefined);
  }
  assert.deepEqual(latestPhotos(historyOnly), [old]);
  for (const sha256 of ["", "A".repeat(64), "a".repeat(63), null, 1])
    assert.equal(validPhotoGroup([{ ...old, sha256 } as PhotoRef]), false);
  for (const record of [
    { ...task([a]), photos: [{ ...a, sha256: b.sha256 }] },
    { ...task([a]), photos: undefined },
    { ...task(undefined), photos: [a] },
    { ...task([old], [], undefined), photos: [old] },
    { ...task(), history: [{ ...assign, photos: [old] }], version: 1, status: "assigned" as const },
    {
      ...task([a]),
      history: [
        { ...assign, photos: [b] },
        { ...submit, photos: [a] },
      ],
    },
    task([a], [{ ...a, sha256: b.sha256 }]),
    task([a], [{ ...old, id: a.id }]),
    task([old], [{ ...old, sha256: a.sha256 }]),
    task([a], [], [a]),
    task([a], undefined, [a]),
    task([a], [b], [a]),
    task([a], [{ ...a, name: "虚构改名" }]),
  ])
    assert.equal(taskIssue(record)?.photosIncomplete, true);
  assert.equal(retainsPhotos(task([a]), returned(b)), false);
  assert.equal(submissionPhotosMatch([a], returned(a), task([b], [a])), false);
  assert.equal(submissionPhotosMatch([], returned(a), task([b], [])), false);
  assert.equal(submissionPhotosMatch([a], returned(b), task([b], [a])), false);
});

test("新巡检图即使已不再沿用也不能丢摘要，旧图及消缺四字段回执仍可读取", async (t) => {
  const legacy = { ...old, id: "11111111111141118111111111111111" };
  const missing = { ...old, id: "11111111111181118111111111111111" };
  const current = { ...missing, sha256: a.sha256 };
  assert.equal(taskIssue(task([legacy, current], [legacy])), undefined);
  assert.equal(taskIssue(task([legacy, missing], [legacy]))?.photosIncomplete, true);
  assert.equal(taskIssue(task([missing]))?.photosIncomplete, true);
  assert.equal(submissionPhotosMatch([fresh], returned(legacy), task([legacy], [missing])), false);
  assert.equal(photoReceiptMatches([fresh], [missing], []), true);
  const mock = t.mock.method(globalThis, "fetch", async () => image(blue));
  await assert.rejects(readTaskPhoto("operator", "S1", "sample", missing, signal), { status: 409 });
  assert.equal(mock.mock.callCount(), 0);
});

test("原图核对提交摘要和响应摘要，拒绝等长替换、坏格式及跨站错单", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => image(blue));
  const before = returned(a);
  const read = (station = "S1", id = "sample") => readTaskPhoto("operator", station, id, a, signal, before);
  await assert.rejects(read("S2"), { status: 403 });
  await assert.rejects(read("S1", "other"), { status: 403 });
  assert.equal(mock.mock.callCount(), 0);
  assert.deepEqual(Buffer.from(await (await read()).arrayBuffer()), blue);
  for (const invalid of [
    image(red),
    image(red, "image/png", ""),
    image(blue, "image/jpeg"),
    image(blue.subarray(1)),
    image(Buffer.alloc(blue.length)),
    image(blue, "image/png", digest(red).digest("base64")),
  ]) {
    mock.mock.mockImplementationOnce(async () => invalid);
    await assert.rejects(read());
  }
  mock.mock.mockImplementationOnce(async () => image(blue, "image/png", ""));
  await read();
});

test("审核回执不能改写旧轮原图或最新结果，无图重提后保留原轮可查", async (t) => {
  const before = task([a]);
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json(returned(b)));
  const review = () =>
    taskAction(signal, "reviewer", "S1", before, { action: "return", note: back.note, photos: [], answers: [] });
  await assert.rejects(review(), PendingReceipt);
  mock.mock.mockImplementationOnce(async () => Response.json({ ...returned(a), result: "虚构替换" }));
  await assert.rejects(review(), PendingReceipt);
  const valid = returned(a);
  mock.mock.mockImplementationOnce(async () => Response.json(valid));
  assert.deepEqual(await review(), valid);
  mock.mock.mockImplementationOnce(async (_url, init) => {
    assert.ok(!("photos" in JSON.parse(String(init?.body))));
    return Response.json(task([a], []));
  });
  const saved = await send(valid, []);
  assert.deepEqual(saved.photos, []);
  assert.deepEqual(saved.history[1].photos, [a]);
  assert.equal(mock.mock.callCount(), 4);
});

test("沿用旧图复查已读内容，未读旧图只核对可得资料，重查不跨任务共享记录", async (t) => {
  const before = returned(old);
  const mock = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) =>
    init.method === "POST" ? Response.json(task([old], [old])) : image(red),
  );
  mock.mock.mockImplementationOnce(async () => image(blue, "image/png", ""));
  await readTaskPhoto("operator", "S1", "sample", old, signal, before);
  await assert.rejects(send(before, [old]), /第 1 张沿用图.*先前读取/);
  const saved = await send(returned(old), [old]);
  assert.deepEqual(saved.photos, [old]);
  assert.equal(mock.mock.callCount(), 5);
});

test("同名混排重提交逐张按回执顺序取件，新图逐字节比对，旧图只传编号", async (t) => {
  const calls: string[] = [];
  const before = returned(old, a);
  const after = task([old, a], [b, a, old]);
  let newImage = red;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push(path.split("/").at(-1) ?? "");
    if (init.method === "POST") {
      assert.deepEqual(JSON.parse(String(init.body)).photos, [
        { name: fresh.name, dataUrl: fresh.dataUrl },
        { id: a.id },
        { id: old.id },
      ]);
      return Response.json(after);
    }
    assert.ok(path.includes("/stations/S1/evidence/sample/"));
    return image(path.endsWith("/b") ? newImage : blue);
  });
  assert.deepEqual(await send(before, [fresh, a, old]), after);
  assert.deepEqual(calls, ["actions", "b", "a", "old"]);
  newImage = blue;
  await assert.rejects(send(before, [fresh, a, old]), /第 1 张新图.*选图/);
});

test("仅沿用时的缺件、失权、错误摘要和回执篡改均不可确认，重查只能读取", async (t) => {
  const before = returned(a);
  const after = task([a], [a]);
  let writes = 0;
  let reads = 0;
  let result: Task[] = [after];
  let status = 408;
  let original = () => image(blue);
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      writes++;
      return Response.json({}, { status });
    }
    if (url.endsWith("/tasks")) return Response.json(result);
    reads++;
    return original();
  });
  await assert.rejects(send(before, [a]), PendingReceipt);
  const recheck = () => send(before, [a], true);
  for (const code of [403, 404, 409, 500]) {
    original = () => Response.json({}, { status: code });
    await assert.rejects(recheck(), /第 1 张沿用图/);
  }
  original = () => image(red);
  await assert.rejects(recheck(), /SHA-256/);
  original = () => image(blue);
  for (const bad of [
    [],
    [before],
    [after, after],
    [{ ...after, stationId: "S2" }],
    [{ ...after, result: "其他虚构结果" }],
    [task([b], [a])],
    [{ ...after, history: [assign, { ...submit, photos: [a] }, back, { ...submit, note: "不同结果", photos: [a] }] }],
    [task([a], [a], [a])],
  ]) {
    result = bad;
    await assert.rejects(recheck(), PendingReceipt);
  }
  assert.equal(writes, 1);
  assert.equal(reads, 5);
  result = [after];
  assert.deepEqual(await recheck(), after);
  assert.equal(reads, 6);
  assert.equal(writes, 1);
  status = 400;
  await assert.rejects(send(before, [a]), { status: 400 });
  status = 409;
  await assert.rejects(
    send(before, [a]),
    (error) => !(error instanceof PendingReceipt) && (error as { status: number }).status === 409,
  );
});

test("切站中止、身份更换均不能让迟到原图触发成功，换身份后不再读下一张", async (t) => {
  const before = returned(a, b);
  const controller = new AbortController();
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "POST") return Response.json(task([a, b], [a, b]));
    reads++;
    if (reads === 1) controller.abort();
    else t.mock.method(identityState, "getState", () => ({ account: {} }));
    return image(blue);
  });
  await assert.rejects(send(before, [a, b], false, controller.signal), { name: "AbortError" });
  await assert.rejects(send(before, [a, b]), PendingReceipt);
  assert.equal(reads, 2);
});
