import {
  distinctTabs,
  initialWorkspace,
  tabGroups,
  visit,
} from "../src/app/dashboard/_components/workspace/navigation";
import { allowedActions, type Energy, reconcile, timestamp, validReading } from "../src/lib/power";
import { normalizePreferences } from "../src/lib/preferences/preferences-config";
import assert from "node:assert/strict";
import test from "node:test";

test("报表与业务记录按固定东八区显示，历史夏令时不推到次月", () => {
  for (const value of ["1991-06-30T23:59:59+08:00", "1991-06-30T15:59:59.999Z", "1991-06-30T08:59:59-07:00"])
    assert.equal(timestamp(value), "1991-06-30 23:59:59");
  assert.equal(timestamp("1991-06-30T16:00:00Z"), "1991-07-01 00:00:00");
  assert.equal(timestamp("2024-02-29T15:59:59Z"), "2024-02-29 23:59:59");
  assert.equal(timestamp("2024-12-31T16:00:00Z"), "2025-01-01 00:00:00");
});

test("计划偏差和日报对账差额分别计算，闰年按日历天数分摊", () => {
  const energy: Energy = {
    stationId: "S1",
    month: "2024-02",
    actualKwh: 82,
    planKwh: 290,
    days: [
      { date: "2024-02-01", kwh: 83, version: 2 },
      { date: "2024-02-02", kwh: 0, version: 1 },
    ],
  };
  const result = reconcile(energy);
  assert.equal(result.daysInMonth, 29);
  assert.equal(result.delta, -208);
  assert.equal(result.sum, 83);
  assert.equal(result.difference, 1);
  assert.equal(result.dailyTarget, 10);
  assert.equal(result.revised, 1);
  assert.equal(reconcile({ ...energy, planKwh: 0 }).rate, null);
});

test("日报读数须为范围内的非负整数", () => {
  for (const value of ["0", "123456", "1000000000"]) assert.ok(validReading(value));
  for (const value of ["", " ", "-1", "1.1", "1e3", "1000000001"]) assert.ok(!validReading(value));
});

test("巡检操作随角色、状态变化，归档后不可编辑", () => {
  const statuses = ["assigned", "submitted", "returned", "archived"] as const;
  assert.deepEqual(
    statuses.map((status) => allowedActions("operator", status)),
    [["submit"], [], ["submit"], []],
  );
  assert.deepEqual(
    statuses.map((status) => allowedActions("reviewer", status)),
    [[], ["return", "archive"], [], []],
  );
  assert.deepEqual(
    statuses.map((status) => allowedActions("manager", status)),
    [[], [], [], []],
  );
});

test("工作台只接收已注册的页面，重新打开移出关闭记录并保留固定标签", () => {
  const energy = "/dashboard/energy";
  const daily = "/dashboard/daily";
  const state = visit({ ...initialWorkspace, tabs: [energy], closed: [daily], pinned: [energy] }, daily);
  assert.deepEqual(state.closed, []);
  assert.deepEqual(visit(state, daily).tabs, [energy, daily]);
  assert.deepEqual(visit(state, "/dashboard/missing").tabs, state.tabs);
  assert.deepEqual(distinctTabs([daily, daily, energy]), [daily, energy]);
  assert.deepEqual(tabGroups(state, daily).find((group) => group.label === "固定")?.items, [energy]);
});

test("偏好白名单保留有效选项并丢弃无效宽度和模式", () => {
  const normalized = normalizePreferences({
    theme_mode: "dark",
    sidebar_width: 500,
    theme_preset: "invalid",
    font_size: "large",
  });
  assert.equal(normalized.theme_mode, "dark");
  assert.equal(normalized.theme_preset, "default");
  assert.equal(normalized.font_size, "large");
  assert.equal(normalized.sidebar_width, 236);
});

test("发电计划完成率按整数电量计算，百分数恰逢半分位向上取整", () => {
  const sample = { stationId: "S1", month: "2026-11", days: [], planKwh: 5_616_000 };
  assert.equal(reconcile({ ...sample, actualKwh: 5_460_156 }).rate, 97.23);
  assert.equal(reconcile({ ...sample, actualKwh: 5_460_155 }).rate, 97.22);
  assert.equal(reconcile({ ...sample, actualKwh: 1, planKwh: 32 }).rate, 3.13);
});
