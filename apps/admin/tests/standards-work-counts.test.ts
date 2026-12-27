import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { statusRevision } from "../src/app/dashboard/plans/plan-data";
import { PlanDiff } from "../src/app/dashboard/standards/changes";
import type { Configuration } from "../src/app/dashboard/standards/shared";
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

test("虚构巡检标准行分别标识维护和只开草稿的复制操作", () => {
  const html = renderToStaticMarkup(
    createElement(StandardTree, {
      rows: [
        {
          stationId: "demo",
          id: "demo-standard",
          version: 1,
          name: "虚构资料标准",
          role: "seed",
          reason: "虚构示例",
          at: "2028-01-02T10:00:00+08:00",
          inspectionType: "区域",
          deviceType: "虚构面板",
          sortOrder: 1,
          itemCount: 1,
        },
      ],
      selected: "demo-standard",
      filtered: false,
      select: assert.fail,
      edit: () => assert.fail(),
      copy: () => assert.fail(),
    }),
  );
  assert.ok(html.includes("维护标准 虚构资料标准"));
  assert.ok(html.includes("复制标准 虚构资料标准 为草稿，保存前不写入"));
});
