import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { Issued, StandardDiff, StoppedReferences } from "../src/app/dashboard/standards/changes";
import { referenceChoices } from "../src/app/dashboard/standards/plan-editor";
import {
  historyOptions,
  referenceUpdates,
  SnapshotCount,
  StandardSection,
} from "../src/app/dashboard/standards/preview";
import { type Catalog, Picker, type PlanImpact, type Standard } from "../src/app/dashboard/standards/shared";
import { StandardTree } from "../src/app/dashboard/standards/standard-tables";
import assert from "node:assert/strict";
import test from "node:test";

const original: Standard = {
  stationId: "demo",
  id: "demo-alpha",
  version: 1,
  name: "虚构标准甲",
  role: "seed",
  at: "2026-01-01T00:00:00+08:00",
  reason: "虚构初版",
  deviceType: "虚构设备",
  inspectionType: "日常巡检",
  sortOrder: 1,
  items: [
    {
      target: "虚构图例",
      name: "颜色",
      standard: "图例颜色",
      method: "记录",
      inputType: "text",
      options: [],
      example: "蓝",
    },
  ],
};
const stopped = { ...original, version: 3, referenceStopped: true };
const other = { ...original, id: "demo-beta", name: "虚构标准乙" };
const plan = {
  stationId: "demo",
  id: "demo-plan",
  version: 2,
  enabled: false,
  name: "虚构方案",
  workPlan: "虚构计划",
  cycle: "每周",
  bindings: [original, other].map(({ id, version }) => ({ id, version })),
  standards: [original, other],
};

test("虚构历史选项和当前值均保留版本、完整时刻与来源", () => {
  const options = historyOptions([
    { ...original, version: 2, role: "operator", at: "2026-01-02T12:34:56+08:00" },
    original,
  ]);
  for (const [value, at, source] of [
    ["1", "2026-01-01 00:00:00", "虚构样例"],
    ["2", "2026-01-02 12:34:56", "运行员"],
  ]) {
    const item = renderToStaticMarkup(options[value]);
    const trigger = renderToStaticMarkup(
      createElement(Picker, { label: "选择历史版本", options, value, change: () => undefined }),
    );
    for (const field of [`V${value}`, at, source]) {
      assert.ok(item.includes(`>${field}<`));
      assert.ok(trigger.includes(`>${field}<`));
    }
  }
});

test("虚构历史引用逐项列出标准、版本、连续编号与排序和数量", () => {
  const standard = { ...original, groupName: "虚构分组", id: `S1-${"0123456789abcdef".repeat(2)}` };
  const html = renderToStaticMarkup(createElement(StandardSection, { standard, index: 0, historical: true }));
  for (const field of [
    `1. ${standard.name}`,
    "V1",
    standard.id,
    standard.groupName,
    standard.deviceType,
    standard.inspectionType,
    "排序 1",
    "1 项",
  ]) {
    assert.ok(html.includes(`>${field}<`));
  }
});

test("虚构目录分开新选与原方案恢复，停止版和空框架均保留可查", () => {
  const summary = ({ items, ...row }: Standard) => ({ ...row, itemCount: items.length });
  const catalog: Catalog = {
    stationId: "demo",
    plans: [plan],
    deviceTypes: [original.deviceType],
    items: [
      { ...summary(stopped), canReference: false },
      { ...summary(other), canReference: true },
      { ...summary(original), id: "demo-empty", name: "虚构框架", itemCount: 0, canReference: false },
    ],
  };
  assert.deepEqual(
    referenceChoices(catalog, []).candidates.map((row) => row.id),
    [other.id],
  );
  const choices = referenceChoices(catalog, [other], plan);
  assert.deepEqual(choices.restore, [original]);
  assert.deepEqual(referenceChoices(catalog, [other, original], plan).restore, []);
  const html = renderToStaticMarkup(
    createElement(StandardTree, {
      rows: catalog.items,
      selected: original.id,
      filtered: true,
      select: () => undefined,
    }),
  );
  assert.match(html, /已停止新引用 · 原号只读/);
  assert.match(html, /空框架 · 暂不可引用/);
});

test("虚构方案全期零单只显示一次，有历史时区分本版快照、零单和未提供", () => {
  const impact: PlanImpact = {
    plan,
    previous: null,
    updates: [],
    taskCount: 0,
    versionTaskCount: 0,
    unversionedTaskCount: 0,
    referenceCounts: plan.bindings.map((ref) => ({ ...ref, taskCount: 0 })),
  };
  const summary = (row: PlanImpact) =>
    renderToStaticMarkup(createElement(Issued, { impact: row })).replace(/<[^>]+>/g, "");
  assert.equal(summary(impact), "全期各版本累计已派 0 单");
  const snapshot = (row: PlanImpact, standard: Standard) =>
    renderToStaticMarkup(createElement(SnapshotCount, { impact: row, standard }));
  for (const standard of plan.standards) assert.equal(snapshot(impact, standard), "");

  const history = {
    ...impact,
    taskCount: 4,
    referenceCounts: [{ ...plan.bindings[0], taskCount: 2 }, impact.referenceCounts[1]],
  };
  assert.match(summary(history), /全期各版本累计已派 4 单 · V2 已派 0 单.*有效、撤派及待核未分列/);
  assert.match(snapshot(history, original), /全期含标准 V1 项目快照 2 单/);
  assert.match(snapshot(history, other), /项目快照 0 单/);
  assert.match(snapshot({ ...history, referenceCounts: [] }, original), /项目快照 未提供/);
});

test("虚构方案启用前提示沿用原版，留存方案分列历史，标准改版显示引用状态", () => {
  const ref = { ...plan.bindings[0], stoppedVersion: stopped.version, currentBinding: true };
  const latest = { ...other, version: 2 };
  const impact: PlanImpact = {
    plan,
    previous: null,
    updates: [latest],
    stoppedReferences: [ref],
    taskCount: 0,
    versionTaskCount: 0,
    unversionedTaskCount: 0,
    referenceCounts: [],
  };
  assert.deepEqual(referenceUpdates(impact), [latest]);
  const current = renderToStaticMarkup(createElement(StoppedReferences, { impact, enabling: true }));
  assert.match(current, /虚构标准甲 · demo-alpha · V3 停止新引用 · 启用后仍沿用 V1/);
  const history = {
    ...impact,
    plan: { ...plan, removed: true },
    stoppedReferences: [{ ...ref, currentBinding: false }],
  };
  assert.match(renderToStaticMarkup(createElement(StoppedReferences, { impact: history })), /仅历史引用 V1/);
  const compared = renderToStaticMarkup(createElement(StandardDiff, { before: original, after: stopped }));
  assert.match(compared, /引用状态.*未停止新引用.*已停止新引用/);
});
