import { fetchFile } from "../src/lib/api";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

const csv = "\ufeff站点,票种\r\nS1,虚构工作票\r\n";
const digest = `sha-256=:${createHash("sha256").update(csv).digest("base64")}:`;
const read = () => fetchFile("manager", "/stations/S1/tickets/export", new AbortController().signal);

test("按响应原始字节核对 CSV，保留无摘要旧服务兼容", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(csv, { headers: { "Content-Digest": digest } }),
  );
  assert.deepEqual(new Uint8Array(await (await read()).arrayBuffer()), new TextEncoder().encode(csv));
  mock.mock.mockImplementation(async () => new Response(csv));
  assert.match(await (await read()).text(), /虚构工作票/);
});

test("按列表摘要下载时，整份旧表及配套旧摘要也不能替代新表", async (t) => {
  const original = createHash("sha256").update(csv).digest("hex");
  const next = createHash("sha256").update(csv.replace("工作票", "操作票")).digest("hex");
  const check = (expected: string) =>
    fetchFile("manager", "/stations/S1/permit-drills/receipts/export", new AbortController().signal, expected);
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(csv, { headers: { "Content-Digest": digest } }),
  );
  await assert.rejects(check(""), /校验信息无效/);
  assert.equal(mock.mock.callCount(), 0);
  assert.equal((await check(original)).size, new TextEncoder().encode(csv).length);
  await assert.rejects(check(next), /当前清单/);
  mock.mock.mockImplementation(async () => new Response(csv));
  await assert.rejects(check(original), /缺少校验信息/);
});

test("航巡报告必须按二进制内容核对下载摘要", async (t) => {
  const bytes = new Uint8Array([0x50, 0x4b, 3, 4, 0, 255, 128]);
  const archive = () => fetchFile("manager", "/stations/S1/survey-reports/export", new AbortController().signal);
  const headers = new Headers({ "Content-Type": "application/zip" });
  t.mock.method(globalThis, "fetch", async () => new Response(bytes, { headers }));
  await assert.rejects(archive(), /缺少校验信息/);
  headers.set("Content-Digest", digest);
  await assert.rejects(archive(), /下载内容与本次响应不符/);
  headers.set("Content-Digest", `sha-256=:${createHash("sha256").update(bytes).digest("base64")}:`);
  assert.deepEqual(new Uint8Array(await (await archive()).arrayBuffer()), bytes);
});

test("收到不同票种的旧表或传输内容不完整时不交给下载按钮", async (t) => {
  const mock = t.mock.method(globalThis, "fetch");
  for (const other of [csv.replace("工作票", "操作票"), csv.slice(1), csv.slice(0, -1)]) {
    mock.mock.mockImplementation(async () => new Response(other, { headers: { "Content-Digest": digest } }));
    await assert.rejects(read(), /下载内容与本次响应不符/);
  }
});
