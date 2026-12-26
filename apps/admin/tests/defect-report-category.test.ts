import { reportDefect, validReportCategories } from "../src/app/dashboard/defects/defects";
import { ApiError } from "../src/lib/api";
import assert from "node:assert/strict";
import test from "node:test";

const original = { id: "demo", name: "虚构类别", deviceType: "逆变器", limitHours: 2 };
const current = { ...original, version: 3 };

test("报缺候选必须有唯一编号和当前版本，旧接口仅接受无版本候选", () => {
  assert.ok(validReportCategories([], false));
  assert.ok(validReportCategories([current], false));
  assert.ok(validReportCategories([original], true));
  assert.ok(!validReportCategories([original], false));
  assert.ok(!validReportCategories([current], true));
  assert.ok(!validReportCategories([current, { ...current, version: 4 }], false));
  for (const version of [null, undefined, 0, -1, 1.5, true, "3", Number.MAX_SAFE_INTEGER + 1]) {
    assert.ok(!validReportCategories([current, { ...original, id: "other", version }], false));
  }
  for (const rows of [null, {}, [null], [{ ...current, id: "" }]]) {
    assert.ok(!validReportCategories(rows, false));
  }
});

test("报缺写入失败不去版重发，重选后只带本次版本，旧报缺仍可省略版本", async (t) => {
  const draft = {
    categoryId: original.id,
    deviceId: "S1-D1",
    description: "虚构报缺",
    level: "major" as const,
    location: "虚构位置",
    shutdown: true,
    lostKwh: 0,
  };
  const writes: unknown[] = [];
  const signal = new AbortController().signal;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.ok(url.endsWith("/stations/S1/defects"));
    assert.equal(init.method, "POST");
    writes.push(JSON.parse(String(init.body)));
    if (writes.length === 1) return Response.json({ error: "缺陷类别已变更，请重新选择" }, { status: 409 });
    if (writes.length === 2) return Response.json({ error: "筛选项无效" }, { status: 400 });
    return Response.json({ ...draft, id: "demo-report" });
  });
  for (const status of [409, 400]) {
    await assert.rejects(
      reportDefect("operator", "S1", signal, { ...draft, categoryVersion: 2 }),
      (e) => e instanceof ApiError && e.status === status,
    );
  }
  await reportDefect("operator", "S1", signal, { ...draft, categoryVersion: current.version });
  await reportDefect("operator", "S1", signal, draft);
  assert.deepEqual(writes, [
    { ...draft, categoryVersion: 2 },
    { ...draft, categoryVersion: 2 },
    { ...draft, categoryVersion: 3 },
    draft,
  ]);
});
