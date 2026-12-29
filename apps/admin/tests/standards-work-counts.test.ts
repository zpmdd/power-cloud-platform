import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { statusRevision } from "../src/app/dashboard/plans/plan-data";
import { PlanDiff } from "../src/app/dashboard/standards/changes";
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
