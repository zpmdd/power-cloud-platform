import { ApiError, jsonRequest } from "../src/lib/api";
import assert from "node:assert/strict";
import test from "node:test";

test("后台只展示服务故障响应提供的规范请求编号", async (t) => {
  const valid = "a1234567890bcedf01234567";
  for (const [status, key, shown] of [
    [503, valid, true],
    [500, valid, true],
    [409, valid, false],
    [403, valid, false],
    [503, "不明记录", false],
    [500, "", false],
  ] as const) {
    const headers = new Headers();
    if (key) headers.set("X-Request-Id", key === valid ? key : "unexpected");
    const stub = t.mock.method(globalThis, "fetch", async () =>
      Response.json({ error: "示例错误" }, { status, headers }),
    );
    try {
      await assert.rejects(jsonRequest("operator", "/stations", new AbortController().signal), (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, status);
        assert.equal(error.message, shown ? `示例错误（请求编号 ${key}）` : "示例错误");
        return true;
      });
    } finally {
      stub.mock.restore();
    }
  }
});
