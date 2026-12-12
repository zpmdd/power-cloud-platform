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

test("收到不同票种的旧表或传输内容不完整时不交给下载按钮", async (t) => {
  const mock = t.mock.method(globalThis, "fetch");
  for (const other of [csv.replace("工作票", "操作票"), csv.slice(1), csv.slice(0, -1)]) {
    mock.mock.mockImplementation(async () => new Response(other, { headers: { "Content-Digest": digest } }));
    await assert.rejects(read(), /下载内容与本次响应不符/);
  }
});
