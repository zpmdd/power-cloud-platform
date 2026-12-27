import { businessEntries } from "../src/app/dashboard/_components/workspace/business";
import { workspaceMenuLocation } from "../src/app/dashboard/organization/organization-view";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构月报目录分别展示组件路径、组件标识和页面地址", () => {
  const month = businessEntries.find((entry) => entry.key === "generation-month");
  assert.ok(month);
  assert.deepEqual(workspaceMenuLocation(month, "reports/generation-month"), {
    componentPath: "dashboard/reports/page",
    componentId: "reports/generation-month",
    pageHref: "/dashboard/work/generation-month",
  });
});

test("虚构年报与月报共用组件，保留年报入口和默认模块标识", () => {
  const year = businessEntries.find((entry) => entry.key === "generation-year");
  assert.ok(year);
  assert.deepEqual(workspaceMenuLocation(year), {
    componentPath: "dashboard/reports/page",
    componentId: "reports",
    pageHref: "/dashboard/work/generation-year",
  });
});
