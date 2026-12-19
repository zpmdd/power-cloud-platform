import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ArchiveActions, DefectSummary, LossInput, Timeline } from "../src/app/dashboard/defects/defect-detail";
import { changeDefect, type Detail, lossForReview, parseLossInput } from "../src/app/dashboard/defects/defects";
import { ApiError } from "../src/lib/api";
import type { Role } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const at = "2026-11-11T13:00:00+08:00";
const original: Detail = {
  id: "DEMO-01",
  stationId: "S1",
  deviceId: "S1-D1",
  deviceName: "虚构设备",
  deviceType: "逆变器",
  categoryId: null,
  categoryName: "示例异常",
  description: "虚构报缺",
  location: "",
  level: "general",
  shutdown: false,
  lostKwh: null,
  reportedAt: at,
  status: "reported",
  version: 1,
  result: "",
  history: [{ at, note: "虚构报缺", action: "report", version: 1, role: "operator", status: "reported" }],
};
const signal = new AbortController().signal;
const note = "虚构处理记录";
type Step = Detail["history"][number];
function append(before: Detail, event: Pick<Step, "action" | "role" | "status"> & Partial<Step>): Detail {
  const version = before.version + 1;
  return {
    ...before,
    version,
    status: event.status,
    lostKwh: event.confirmedLostKwh ?? before.lostKwh,
    history: [...before.history, { note, at, version, ...event }],
  };
}
const submit = (before: Detail, amount?: number) =>
  append(before, {
    action: "submit",
    role: "operator",
    status: "submitted",
    ...(amount === undefined ? {} : { proposedLostKwh: amount }),
  });
const archive = (before: Detail, amount?: number) =>
  append(before, {
    action: "archive",
    role: "reviewer",
    status: "archived",
    ...(amount === undefined ? {} : { confirmedLostKwh: amount }),
  });
const first = submit(original, 17);
const returned = append(first, { action: "return", role: "reviewer", status: "returned" });
const failure = (status: number) => (error: unknown) => error instanceof ApiError && error.status === status;
const noop = () => assert.fail("仅静态渲染");

test("仅运行员可在未报的普通单和航巡单提交时补报，未知、零值和非法输入有别", () => {
  const field = (item: Detail, role: Role = "operator", value = "") =>
    renderToStaticMarkup(createElement(LossInput, { role, item, value, onChange: noop, disabled: false }));
  assert.match(field(original), /未知请留空，无损失填 0/);
  assert.match(field({ ...original, imageryId: "demo" }), /归档前不计入演示月报/);
  assert.match(field(returned), /value=""/);
  assert.doesNotMatch(field(returned), /17 kWh|value="17"/);
  for (const item of [first, archive(first, 17), { ...original, lostKwh: 0 }, { ...original, lostKwh: 2 }])
    assert.equal(field(item), "");
  for (const role of ["manager", "reviewer"] as const) assert.equal(field(original, role), "");
  for (const blank of ["", " \t "]) assert.equal(parseLossInput(blank), undefined);
  for (const valid of ["0", " 17 ", "1000000000"]) {
    assert.equal(parseLossInput(valid), Number(valid));
    assert.doesNotMatch(field(original, "operator", valid), /role="alert"/);
  }
  for (const invalid of ["-1", "+2", "1.2", "1e3", "1000000001", "0,1", "0x10"]) {
    assert.equal(parseLossInput(invalid), null);
    assert.match(field(original, "operator", invalid), /请输入 0 至 1,000,000,000 的整数/);
  }
});

test("只有末版带补报才显示明确数值和默认未勾选的确认框，归档前后区分未报与零", () => {
  const render = (item: Detail) =>
    renderToStaticMarkup(
      createElement(ArchiveActions, { amount: lossForReview(item).amount, cancel: noop, confirm: noop }),
    );
  for (const amount of [0, 1_000_000_000]) {
    const pending = submit(returned, amount);
    const html = render(pending);
    assert.match(html, /type="checkbox"/);
    assert.doesNotMatch(html, / checked/);
    assert.ok(html.includes(`${amount.toLocaleString("zh-CN")} kWh`));
    assert.match(html, /<button[^>]+disabled=""[^>]*>确认归档/);
  }
  for (const before of [original, returned, { ...original, lostKwh: 0 }]) {
    assert.doesNotMatch(render(submit(before)), /checkbox| disabled=/);
  }
  const summary = (item: Detail) => renderToStaticMarkup(createElement(DefectSummary, { item }));
  assert.match(summary(submit(returned, 0)), /初报未知/);
  assert.match(summary(archive(submit(returned))), /未知（未报）/);
  assert.match(summary(archive(submit(returned, 0), 0)), />0 kWh</);
});

test("正序和倒序时间线均按版本保留退回、未补报和归档确认，不回填旧值", () => {
  for (const newestFirst of [true, false]) {
    for (const amount of [undefined, 0]) {
      const row = archive(submit(returned, amount), amount);
      const html = renderToStaticMarkup(
        createElement(Timeline, { defectId: row.id, history: row.history, newestFirst }),
      );
      assert.match(html, /补报损失电量 17 kWh · 已退回，未采用/);
      assert.equal(html.indexOf("重新提交") < html.indexOf("17 kWh"), newestFirst);
      if (amount === undefined) {
        assert.match(html, /本次未补报损失电量/);
        assert.doesNotMatch(html, /归档确认损失电量/);
      } else {
        assert.match(html, /补报损失电量 0 kWh · 已确认归档/);
        assert.match(html, /归档确认损失电量 0 kWh/);
      }
    }
  }
});

test("开始、进展、退回、空白重提和普通归档沿用原正文，补报和确认各只发本步字段", async (t) => {
  let response: Detail = original;
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.ok(url.endsWith("/stations/S1/defects/DEMO-01/actions"));
    bodies.push(JSON.parse(String(init.body)));
    return Response.json(response);
  });
  for (const action of ["start", "progress"] as const) {
    response = append(returned, { action, role: "operator", status: "returned" });
    await changeDefect("operator", returned, signal, action, note);
    assert.deepEqual(bodies.pop(), { action, version: 3, note });
  }
  response = returned;
  await changeDefect("reviewer", first, signal, "return", note);
  assert.deepEqual(bodies.pop(), { action: "return", version: 2, note });
  for (const [before, amount] of [
    [returned, 0],
    [returned, 1_000_000_000],
    [returned, undefined],
    [{ ...original, lostKwh: 0 }, undefined],
  ] as const) {
    const sent = submit(before, amount);
    response = sent;
    await changeDefect("operator", before, signal, "submit", note, at, [], { proposedLostKwh: amount });
    assert.deepEqual(bodies.pop(), {
      action: "submit",
      note,
      version: before.version,
      recoveredAt: at,
      ...(amount === undefined ? {} : { proposedLostKwh: amount }),
    });
    response = archive(sent, amount);
    await changeDefect("reviewer", sent, signal, "archive", "", undefined, [], { confirmLostKwh: amount });
    assert.deepEqual(bodies.pop(), {
      action: "archive",
      note: "",
      version: sent.version,
      ...(amount === undefined ? {} : { confirmLostKwh: amount }),
    });
  }
  assert.equal(bodies.length, 0);
});

test("初报零值不可改，错岗、错动作、非法数和沿用上次确认均在发送前拒绝", async (t) => {
  const send = t.mock.method(globalThis, "fetch", noop);
  const pending = submit(returned, 0);
  for (const item of [{ ...original, lostKwh: 0 }, { ...original, lostKwh: 6 }, pending, archive(pending, 0)]) {
    await assert.rejects(
      changeDefect("operator", item, signal, "submit", note, "", [], { proposedLostKwh: 4 }),
      failure(400),
    );
  }
  for (const value of [-1, 1.1, 1_000_000_001, Number.NaN]) {
    await assert.rejects(
      changeDefect("operator", original, signal, "submit", note, "", [], { proposedLostKwh: value }),
      failure(400),
    );
    assert.ok(lossForReview(submit(original, value)).error);
  }
  for (const role of ["reviewer", "manager"] as const)
    await assert.rejects(
      changeDefect(role, original, signal, "submit", note, "", [], { proposedLostKwh: 0 }),
      failure(400),
    );
  for (const action of ["start", "progress", "return", "archive"] as const)
    await assert.rejects(
      changeDefect("operator", original, signal, action, note, "", [], { proposedLostKwh: 0 }),
      failure(400),
    );
  await assert.rejects(
    changeDefect("reviewer", pending, signal, "return", note, "", [], { confirmLostKwh: 0 }),
    failure(400),
  );
  await assert.rejects(
    changeDefect("manager", pending, signal, "archive", note, "", [], { confirmLostKwh: 0 }),
    failure(403),
  );
  await assert.rejects(changeDefect("reviewer", pending, signal, "archive", note), failure(409));
  for (const item of [pending, submit(returned), { ...first, version: 5 }, { ...first, lostKwh: 0 }])
    await assert.rejects(
      changeDefect("reviewer", item, signal, "archive", note, "", [], { confirmLostKwh: 17 }),
      failure(409),
    );
  assert.equal(send.mock.callCount(), 0);
});

test("对错站、错版、提前采用、旧服务漏记、历史丢失和归档不符的回执不报成功", async (t) => {
  const pending = submit(returned, 0);
  const done = archive(pending, 0);
  let result: Detail = pending;
  t.mock.method(globalThis, "fetch", async () => Response.json(result));
  for (const wrong of [
    { ...pending, stationId: "S2" },
    { ...pending, version: 5 },
    { ...pending, lostKwh: 0 },
    submit(returned),
    submit(returned, 17),
    { ...pending, history: pending.history.slice(2) },
  ]) {
    result = wrong;
    await assert.rejects(
      changeDefect("operator", returned, signal, "submit", note, "", [], { proposedLostKwh: 0 }),
      failure(409),
    );
  }
  for (const wrong of [
    { ...done, lostKwh: null },
    { ...done, lostKwh: 17 },
    { ...archive(pending), lostKwh: 0 },
    { ...done, history: [...done.history, done.history[4]] },
    { ...done, history: done.history.map((step) => (step.version === 2 ? { ...step, version: 3 } : step)) },
    archive(pending, 17),
  ]) {
    result = wrong;
    await assert.rejects(
      changeDefect("reviewer", pending, signal, "archive", note, "", [], { confirmLostKwh: 0 }),
      failure(409),
    );
  }
});

test("带补报提交仍按编号逐字节核图，旧服务拒绝时不自动删字段重发", async (t) => {
  const photo = { name: "虚构示例.png", dataUrl: "data:image/png;base64,AQIDBA==" };
  const row = submit(original, 0);
  row.history[1].photos = [{ id: "demo-image", name: photo.name, mime: "image/png", size: 4 }];
  let lastByte = 4;
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      writes++;
      assert.deepEqual(JSON.parse(String(init.body)), {
        action: "submit",
        version: 1,
        note,
        photos: [photo],
        proposedLostKwh: 0,
      });
      if (writes === 3) return Response.json({ error: "当前操作不支持该字段" }, { status: 400 });
      return Response.json(row);
    }
    assert.ok(url.endsWith("/stations/S1/defects/DEMO-01/photos/demo-image"));
    return new Response(Uint8Array.of(1, 2, 3, lastByte), { headers: { "Content-Type": "image/png" } });
  });
  const run = () => changeDefect("operator", original, signal, "submit", note, "", [photo], { proposedLostKwh: 0 });
  assert.deepEqual(await run(), row);
  lastByte = 5;
  await assert.rejects(run(), /核对新附图/);
  await assert.rejects(run(), /不支持损失电量补报.*已保留/);
  assert.equal(writes, 3);
});
