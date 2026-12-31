import { statusRevision } from "../src/app/dashboard/plans/plan-data";
import { configurationDraft, type Reference } from "../src/app/dashboard/standards/shared";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构标准副本以预填内容为起点，保留未整理的输入和巡视项目修改", () => {
  const name = "虚构图卡（副本）";
  const reason = "复制标准草稿";
  const item = { target: "虚构色块", name: "颜色", options: ["蓝", "绿"] };
  const body = { name, sortOrder: 0, items: [item] };
  const fields = { name, sortOrder: "0" };
  const initial = configurationDraft(body, reason, fields);
  assert.notEqual(configurationDraft(body, reason, { ...fields, sortOrder: "" }), initial);
  assert.notEqual(configurationDraft({ ...body, items: [{ ...item, name: "色调" }] }, reason, fields), initial);
  assert.notEqual(configurationDraft(body, "", fields), initial);
  assert.equal(configurationDraft({ ...body, items: [{ ...item }] }, reason, fields), initial);
  assert.equal(body.sortOrder, 0);
});

test("虚构方案增减、重排、恢复原绑定和勾选更新引用按实际内容判断", () => {
  const first = { id: "demo-blue", version: 1 };
  const next = { id: "demo-green", version: 2 };
  const draft = (bindings: Reference[]) => configurationDraft({ version: 1, bindings }, "");
  const initial = draft([first, next]);
  assert.notEqual(draft([next]), initial);
  assert.notEqual(draft([next, first]), initial);
  assert.equal(draft([{ ...first }, next]), initial);
  assert.notEqual(draft([{ ...first, version: 2 }]), draft([]));
});

test("虚构方案启停预案本身不算手填，单独修改和还原变更说明可区分", () => {
  const plan = {
    stationId: "demo",
    id: "demo-plan",
    version: 1,
    name: "虚构图卡巡检",
    enabled: false,
    cycle: "每周",
    workPlan: "虚构周计划",
    bindings: [{ id: "demo-blue", version: 1 }],
  };
  const initial = configurationDraft(statusRevision(plan).body, "");
  assert.notEqual(configurationDraft(statusRevision(plan).body, "虚构启用说明"), initial);
  assert.equal(configurationDraft(statusRevision(plan).body, ""), initial);
});
