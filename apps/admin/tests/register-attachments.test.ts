import {
  type Attachment,
  checkedManifest,
  checkedReceipt,
  findSaved,
  type Manifest,
  prepareFile,
  type Selection,
  uploadBody,
  verifiedDownload,
} from "../src/app/dashboard/devices/register-attachments-file";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

const signal = new AbortController().signal;
const source: Manifest = { stationId: "S1", deviceId: "S1-D1", registerVersion: 2, version: 0, items: [] };
const name = "虚构样例.TXT";
const sample = (body: string, label = name) => new File([body], label, { type: "text/plain" });
function entry(file: Selection, id = "1".repeat(32)): Attachment {
  const { dataUrl, ...fields } = file;
  assert.ok(dataUrl);
  return { ...fields, version: file.version + 1, id, role: "operator", uploadedAt: "2026-12-02T12:00:00+08:00" };
}

test("虚构原件保留 BOM、换行和图片字节，只发五字段，同次重试固定请求号", async () => {
  // 单像素虚构色块。
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQLNkLAAH0AUtDk1unAAAAAElFTkSuQmCC";
  const jpeg =
    "/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAJgABAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwA//9k=";
  for (const [bytes, label, mime, ext] of [
    [Buffer.from("\uFEFF虚构\t样例\r\n"), name, "text/plain", "txt"],
    [Buffer.from(png, "base64"), "虚构.PnG", "image/png", "png"],
    [Buffer.from(jpeg, "base64"), "虚构.JpEg", "image/jpeg", "jpg"],
  ] as const) {
    const file = new File([bytes], label, { type: mime });
    const selected = await prepareFile(file, source, signal);
    const body = uploadBody(selected);
    assert.deepEqual(body, {
      registerVersion: 2,
      version: 0,
      requestId: selected.requestId,
      name: label,
      dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
    });
    assert.match(body.requestId, /^[0-9a-f]{32}$/);
    assert.deepEqual(uploadBody(selected), body);
    assert.notEqual((await prepareFile(file, source, signal)).requestId, body.requestId);
    assert.equal(selected.sha256, createHash("sha256").update(bytes).digest("hex"));
    const item = entry(selected);
    assert.equal(await verifiedDownload(file, item, signal), `电力云平台-设备资料-${item.id}.${ext}`);
  }
});

test("文件名和字节边界，拒绝路径、错后缀、错格式、无效文本及空文件", async () => {
  const max = 512 * 1024;
  const body = "x".repeat(max);
  const full = await prepareFile(sample(body, `${"虚".repeat(124)}.txt`), source, signal);
  assert.equal(full.size, max);
  for (const file of [
    sample(`${body}x`),
    sample(""),
    sample("\uFEFF"),
    sample("虚构\uFEFF"),
    sample("虚\0构"),
    new File([Uint8Array.of(255)], name),
    new File(["虚构"], "虚构.png"),
    ...[
      `${"虚".repeat(125)}.txt`,
      " 虚构.txt",
      "虚构.txt ",
      "目录/虚构.txt",
      "目录\\虚构.txt",
      "虚构\n.txt",
      "虚构.html",
      ".txt",
      "虚构.png",
    ].map((label) => sample("虚构", label)),
  ])
    await assert.rejects(prepareFile(file, source, signal));
});

test("同名不同号、后续登记和追加仍按请求号回查，不能以同名文件推定成功", async () => {
  const first = await prepareFile(sample("虚构甲"), source, signal);
  const a = entry(first);
  const one = checkedManifest({ ...source, version: 1, items: [a] }, source);
  const second = await prepareFile(sample("虚构乙"), one, signal);
  const b = entry(second, "2".repeat(32));
  const two = checkedManifest({ ...one, version: 2, items: [a, b], registerVersion: 3 }, source, one);
  assert.equal(findSaved(one, second), undefined);
  assert.equal(findSaved(two, first, checkedReceipt(a, first)), a);
  assert.equal(findSaved(two, second), b);
  assert.throws(() => findSaved(one, second, b));
  assert.throws(() => findSaved(two, first, { ...a, id: b.id }));
  assert.equal(findSaved(two, first), a);
  assert.throws(() => findSaved(two, { ...second, requestId: a.requestId }));
  for (const invalid of [
    { ...two, deviceId: "S1-D2" },
    { ...two, stationId: "S2" },
    { ...two, registerVersion: 1 },
    { ...two, items: [a] },
    { ...two, items: [b, a] },
    { ...two, items: [a, { ...b, requestId: a.requestId }] },
    { ...two, items: [a, { ...b, id: a.id }] },
    { ...two, items: [a, { ...b, stationId: "S2" }] },
    { ...two, items: [a, { ...b, registerVersion: 4 }] },
    { ...two, items: [{ ...a, sha256: b.sha256 }, b] },
  ])
    assert.throws(() => checkedManifest(invalid, source, one));
  assert.throws(() => checkedManifest(one, source, two));
});

test("拒绝错站、错设备、错版本、错字节和异常回执", async () => {
  const file = await prepareFile(sample("虚构回执"), source, signal);
  const saved = entry(file);
  assert.equal(checkedReceipt(saved, file), saved);
  for (const change of [
    { stationId: "S2" },
    { deviceId: "S1-D2" },
    { id: "../" },
    { registerVersion: 1 },
    { version: 2 },
    { requestId: "2".repeat(32) },
    { name: "虚构另一份.txt" },
    { role: "manager" },
    { uploadedAt: "无效" },
    { mime: "image/png" },
    { size: file.size + 1 },
    { sha256: "a".repeat(64) },
    { dataUrl: file.dataUrl },
  ])
    assert.throws(() => checkedReceipt({ ...saved, ...change } as Attachment, file));
});

test("只接受匹配清单的原件，可带 UTF-8 字符集，拒绝同长度异文、错误 MIME 和迟到响应", async () => {
  const file = await prepareFile(sample("虚构甲"), source, signal);
  const saved = entry(file);
  const blob = (data: string, type = "text/plain; charset=utf-8") => new Blob([data], { type });
  assert.match(await verifiedDownload(blob("虚构甲"), saved, signal), /\.txt$/);
  for (const other of [
    blob("虚构乙"),
    blob("虚构"),
    blob("虚构甲", "text/html"),
    blob("虚构甲", "text/plain;charset=gbk"),
    blob("虚构甲", ""),
  ]) {
    await assert.rejects(verifiedDownload(other, saved, signal));
  }
  const controller = new AbortController();
  const read = verifiedDownload(blob("虚构甲"), saved, controller.signal);
  controller.abort();
  await assert.rejects(read, { name: "AbortError" });
  await assert.rejects(prepareFile(sample("虚构"), source, controller.signal), { name: "AbortError" });
});
