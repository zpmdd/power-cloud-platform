import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { DispatchCounts } from "../src/app/dashboard/plans/dispatch-counts";
import { statusRevision } from "../src/app/dashboard/plans/plan-data";
import { Issued, PlanDiff } from "../src/app/dashboard/standards/changes";
import { MonthlyCounts } from "../src/app/dashboard/standards/plans";
import type { Catalog, Configuration } from "../src/app/dashboard/standards/shared";
import { StandardTree } from "../src/app/dashboard/standards/standard-tables";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构方案改版区分未填与明确的零，启停保留计划数和标准版本", () => {
  const before: Configuration = {
    stationId: "demo",
    id: "demo-plan",
    name: "虚构资料核对",
    version: 1,
    cycle: "每周",
    workPlan: "虚构周计划",
    enabled: false,
    bindings: [{ id: "demo-standard", version: 1 }],
  };
  const after = { ...before, version: 2, plannedExecutionCount: 0 };
  const text = renderToStaticMarkup(createElement(PlanDiff, { before, after, names: new Map() })).replace(
    /<[^>]+>/g,
    "",
  );
  assert.ok(text.includes("计划执行数—0"));
  const revision = statusRevision(after);
  assert.equal(revision.body.plannedExecutionCount, 0);
  assert.equal(revision.expectedPlan.plannedExecutionCount, 0);
  assert.equal(revision.expectedPlan.version, 3);
  assert.deepEqual(revision.body.bindings, before.bindings);
});

test("虚构巡检方案按首派月列单数与其中执行数，详情保留全期派单", () => {
  const plan = {
    stationId: "demo",
    id: "demo-plan",
    name: "虚构周期巡检",
    version: 2,
    cycle: "每月",
    workPlan: "虚构计划",
    enabled: true,
    bindings: [],
    standards: [],
  };
  const cells = (counts: DispatchCounts & { executedCount: number }) =>
    renderToStaticMarkup(createElement(MonthlyCounts, { plan: { ...plan, ...counts } }));
  const text = (html: string) =>
    html
      .replace(/<[^>]+>/g, " ")
      .trim()
      .replace(/\s+/g, " ");
  const empty = cells({ taskCount: 0, executedCount: 0 });
  assert.equal(text(empty), "0 0");
  assert.match(empty, /有效、撤派及待核未分列/);
  const counts = { taskCount: 4, issuedCount: 4, effectiveCount: 3, withdrawnCount: 1, executedCount: 2 };
  assert.equal(text(cells(counts)), "4 单 · 仍有效 3 单 · 已核撤派 1 单 · 待核 0 单 2");
  assert.match(text(cells({ taskCount: 4, unverifiedCount: 1, executedCount: 2 })), /待核.*历史留存 4 单 · 待核 1 单/);
  const impact = {
    ...counts,
    plan,
    previous: null,
    updates: [],
    versionTaskCount: 4,
    unversionedTaskCount: 0,
    referenceCounts: [],
  };
  const detail = renderToStaticMarkup(createElement(Issued, { impact, readOnly: true }));
  assert.match(text(detail), /全期各版本累计已派 4 单/);
});

test("虚构巡检标准不重复分组，保留项目数、版本、引用限制与维护或复制入口", () => {
  const standard: Catalog["items"][number] = {
    stationId: "demo",
    id: "demo-standard",
    version: 1,
    name: "虚构资料标准",
    role: "seed",
    reason: "虚构示例",
    at: "2028-01-02T10:00:00+08:00",
    inspectionType: "日常巡检",
    deviceType: "虚构面板",
    sortOrder: 1,
    itemCount: 3,
  };
  const html = renderToStaticMarkup(
    createElement(StandardTree, {
      rows: [
        standard,
        {
          ...standard,
          id: "demo-stopped",
          name: "虚构留存标准",
          groupName: "虚构分组",
          deviceType: "虚构设备",
          referenceStopped: true,
        },
      ],
      selected: standard.id,
      filtered: true,
      select: assert.fail,
      edit: () => assert.fail(),
      copy: () => assert.fail(),
    }),
  );
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.equal(text.match(/虚构面板/g)?.length, 1);
  assert.match(text, /虚构资料标准 3 项 V1 日常巡检 维护 更多/);
  assert.doesNotMatch(text, /可新引用/);
  assert.match(text, /虚构分组.*虚构留存标准 · 虚构设备.*已停止新引用 · 原号只读/);
  assert.match(html, /aria-label="1\. 虚构资料标准 · 虚构面板 · 3 项 · V1 · 可新引用" aria-pressed="true"/);
  assert.ok(html.includes("维护标准 虚构资料标准"));
  assert.ok(html.includes('aria-description="复制标准、停止新引用"'));
  assert.ok(html.includes("复制标准 虚构留存标准 为草稿，保存前不写入"));
});
