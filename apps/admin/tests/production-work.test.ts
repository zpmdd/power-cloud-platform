import { initialWorkTab, initialWorkYear, selectPage } from "../src/app/dashboard/production/work-entry";
import assert from "node:assert/strict";
import test from "node:test";

test("生产入口分别定位方案、下达、新建及工单阶段，综合页仍由角色决定", () => {
  assert.equal(initialWorkTab("production-plans"), "plans");
  assert.equal(initialWorkTab("production-items"), "plans");
  assert.equal(initialWorkTab("dispatch"), "dispatch");
  assert.equal(initialWorkTab("production-create"), "create");
  assert.equal(initialWorkTab("production-execute"), "execute");
  assert.equal(initialWorkTab("production-review"), "review");
  assert.equal(initialWorkTab("production-maintain"), "history");
  assert.equal(initialWorkTab(), "");
});

test("新建和维护默认采用所选月份的年度，切换执行和审核可查跨年任务", () => {
  const month = "2032-06";
  assert.equal(initialWorkYear("production-create", "create", month), "2032");
  assert.equal(initialWorkYear("production-maintain", "history", month), "2032");
  assert.equal(initialWorkYear("production-create", "execute", month), "");
  assert.equal(initialWorkYear("production-review", "review", month), "");
  assert.equal(initialWorkYear(undefined, "history", month), "");
});

test("按页全选及取消只作用于本页，保留其他页选中工单的版本", () => {
  const first = [{ id: "虚构甲", version: 3 }];
  const next = [
    { id: "虚构乙", version: 2 },
    { id: "虚构丙", version: 1 },
  ];
  const both = selectPage(first, next, true);
  assert.deepEqual(both, [...first, ...next]);
  assert.deepEqual(selectPage(both, next, false), first);
});
