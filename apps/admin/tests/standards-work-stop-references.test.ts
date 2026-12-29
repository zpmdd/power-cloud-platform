import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Catalog, Configuration } from "../src/app/dashboard/standards/shared";
import { StandardTree, StopReferenceButton } from "../src/app/dashboard/standards/standard-tables";
import { currentBindings, StopSummary } from "../src/app/dashboard/standards/stop-references";
import assert from "node:assert/strict";
import test from "node:test";

const standard: Catalog["items"][number] = {
  stationId: "demo",
  id: "demo-a",
  version: 3,
  name: "虚构巡检标准",
  role: "seed",
  at: "2026-01-01T00:00:00+08:00",
  reason: "虚构样例",
  groupName: "虚构分组",
  deviceType: "虚构设备",
  inspectionType: "日常巡检",
  sortOrder: 1,
  itemCount: 2,
  canReference: true,
};
const empty = { ...standard, id: "demo-b", itemCount: 0, canReference: false };
const rows = [standard, empty];

test("标准库工具栏对应所选原号，同名空框架子行仍有独立停止入口，组头只展开及计数", () => {
  const stop = () => undefined;
  const toolbar = renderToStaticMarkup(createElement(StopReferenceButton, { standard, stop }));
  assert.match(toolbar, /aria-label="停止新引用 · 所选 · 虚构巡检标准 · demo-a · V3"/);
  const tree = renderToStaticMarkup(
    createElement(StandardTree, {
      rows,
      selected: standard.id,
      filtered: false,
      select: () => undefined,
      edit: () => undefined,
      copy: () => undefined,
      stop,
    }),
  );
  assert.match(tree, /aria-expanded="true".*虚构分组.*2 条/);
  const actions = tree.match(/<button[^>]+aria-label="更多操作[^>]+>/g) ?? [];
  assert.equal(actions.length, 2);
  assert.match(actions[1], /虚构巡检标准 · demo-b · V3/);
  assert.match(actions[1], /aria-description="复制标准、停止新引用"/);
  assert.match(actions[1], /aria-haspopup="menu"/);
  assert.doesNotMatch(actions[1], / disabled=/);
});

test("本站现行方案按原号分别显示启停、方案版本及所用标准版本，历史另存", () => {
  const plan: Configuration = {
    stationId: standard.stationId,
    id: "demo-plan-a",
    name: "虚构早班",
    enabled: true,
    version: 6,
    workPlan: "虚构计划",
    cycle: "每日",
    bindings: [{ id: standard.id, version: 1 }],
  };
  const catalog: Catalog = {
    stationId: standard.stationId,
    items: rows,
    deviceTypes: [standard.deviceType],
    plans: [
      plan,
      {
        ...plan,
        id: "demo-plan-b",
        name: "虚构晚班",
        enabled: false,
        version: 4,
        bindings: [{ id: standard.id, version: 3 }],
      },
      { ...plan, id: "demo-history", name: "虚构旧方案", removed: true },
    ],
  };
  const bindings = currentBindings(standard, catalog);
  assert.ok(bindings);
  const summary = renderToStaticMarkup(createElement(StopSummary, { standard, bindings }));
  assert.match(summary, /虚构分组 · 2 项 · 当前 V3 → 留存 V4/);
  assert.match(summary, /本站现行引用方案（2）/);
  assert.match(summary, /虚构早班 · demo-plan-a.*方案 V6（启用） · 沿用标准 V1/);
  assert.match(summary, /虚构晚班 · demo-plan-b.*方案 V4（停用） · 沿用标准 V3/);
  assert.match(summary, /按原版派发.*已派工单和历史版本保留/);
  assert.deepEqual(currentBindings(empty, catalog), []);
});
