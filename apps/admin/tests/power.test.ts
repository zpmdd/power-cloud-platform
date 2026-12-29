import {
  distinctTabs,
  initialWorkspace,
  tabGroups,
  visit,
} from "../src/app/dashboard/_components/workspace/navigation";
import { allowedActions, type Energy, reconcile, timestamp, validReading } from "../src/lib/power";
import {
  GUEST_PREFERENCES_KEY,
  normalizePreferences,
  PREFERENCE_DEFAULTS,
} from "../src/lib/preferences/preferences-config";
import { THEME_PRESET_OPTIONS } from "../src/lib/preferences/theme";
import { createPreferencesStore } from "../src/stores/preferences/preferences-store";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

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

test("六套主题按展示顺序排列，保留原有四个预设键和显示模式", () => {
  const presets = [
    ["government-blue", "政务蓝"],
    ["energy-green", "绿色能源"],
    ["default", "原项目配色"],
    ["brutalist", "粗犷"],
    ["soft-pop", "柔和"],
    ["tangerine", "柑橘"],
  ];
  assert.deepEqual(
    THEME_PRESET_OPTIONS.map(({ value, label }) => [value, label]),
    presets,
  );
  for (const [theme_preset] of presets) {
    for (const theme_mode of ["light", "dark", "system"]) {
      const saved = { theme_preset, theme_mode, sidebar_width: 196, font_size: "medium", sidebar_variant: "inset" };
      assert.deepEqual(normalizePreferences(saved), { ...PREFERENCE_DEFAULTS, ...saved });
    }
  }
});

test("新用户和无效预设回退到政务蓝，独立保留有效偏好", () => {
  assert.equal(PREFERENCE_DEFAULTS.theme_preset, "government-blue");
  for (const raw of [null, undefined, {}, { theme_preset: "" }, { theme_preset: ["default"] }]) {
    assert.equal(normalizePreferences(raw).theme_preset, "government-blue");
  }
  const normalized = normalizePreferences({
    theme_mode: "dark",
    sidebar_width: 500,
    theme_preset: "invalid",
    font_size: "large",
  });
  assert.equal(normalized.theme_mode, "dark");
  assert.equal(normalized.theme_preset, "government-blue");
  assert.equal(normalized.font_size, "large");
  assert.equal(normalized.sidebar_width, 236);
});

function preferencePages(t: TestContext) {
  const storage = new Map([[GUEST_PREFERENCES_KEY, JSON.stringify({ theme_preset: "default" })]]);
  const attributes = new Map([["data-theme-mode", "light"]]);
  const documentElement = {
    getAttribute: attributes.get.bind(attributes),
    setAttribute: attributes.set.bind(attributes),
    classList: { contains: () => false },
  };
  const localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: storage.set.bind(storage) };
  Object.assign(globalThis, { document: { documentElement }, window: { localStorage } });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
  });
  const a = createPreferencesStore();
  const b = createPreferencesStore();
  a.getState().refresh();
  b.getState().refresh();
  return { a, b, attributes, storage, localStorage };
}

test("读取旧预设不覆盖，恢复默认设置使用政务蓝、系统黑体、大字号和全宽", (t) => {
  const { a, attributes, storage } = preferencePages(t);
  const { refresh, setPreference, resetPreferences } = a.getState();
  assert.equal(attributes.get("data-theme-preset"), "default");
  assert.equal(attributes.get("data-font-size"), "large");
  assert.equal(attributes.get("data-content-layout"), "full-width");
  setPreference("font_size", "small");
  setPreference("content_layout", "centered");
  setPreference("font_zh", "notoSansSC");
  setPreference("theme_preset", "energy-green");
  refresh();
  assert.equal(a.getState().values.theme_preset, "energy-green");
  assert.equal(attributes.get("data-font-size"), "small");
  assert.equal(attributes.get("data-content-layout"), "centered");
  assert.equal(attributes.get("data-font-zh"), "notoSansSC");
  resetPreferences();
  assert.equal(attributes.get("data-theme-preset"), "government-blue");
  assert.equal(attributes.get("data-font-size"), "large");
  assert.equal(attributes.get("data-content-layout"), "full-width");
  assert.equal(attributes.get("data-font-zh"), "system");
  assert.equal(storage.get(GUEST_PREFERENCES_KEY), JSON.stringify(PREFERENCE_DEFAULTS));
});

test("跨页通知迟到时保留其他页的配色、宽度和字号，局部重置只改指定项", (t) => {
  const { a, b } = preferencePages(t);
  const first = a.getState();
  const second = b.getState();
  first.setPreference("theme_preset", "energy-green");
  second.setPreference("sidebar_width", 207);
  first.refresh();
  assert.equal(a.getState().values.theme_preset, "energy-green");
  assert.equal(a.getState().values.sidebar_width, 207);
  second.setPreference("font_size", "medium");
  first.setPreference("theme_preset", "tangerine");
  assert.equal(a.getState().values.font_size, "medium");
  second.resetPreferences(["font_size"]);
  first.refresh();
  assert.equal(a.getState().values.font_size, "large");
  assert.deepEqual(a.getState().values, { ...PREFERENCE_DEFAULTS, theme_preset: "tangerine", sidebar_width: 207 });
  first.setPreference("theme_preset", "soft-pop");
  second.setPreference("theme_preset", "default");
  first.refresh();
  assert.equal(a.getState().values.theme_preset, "default");
});

test("禁写时保留本页改动，通知和重试分别合并其他页的最新值", (t) => {
  const { a, b, localStorage } = preferencePages(t);
  const denied = t.mock.method(localStorage, "setItem", () => {
    throw new Error("模拟存储已满");
  });
  a.getState().setPreference("theme_preset", "energy-green");
  a.getState().setPreference("font_zh", "wenkai");
  denied.mock.restore();
  b.getState().setPreference("sidebar_width", 320);
  a.getState().refresh();
  assert.equal(a.getState().failed, true);
  assert.equal(a.getState().values.theme_preset, "energy-green");
  assert.equal(a.getState().values.sidebar_width, 320);
  b.getState().setPreference("font_size", "small");
  a.getState().flush();
  assert.equal(a.getState().failed, false);
  b.getState().refresh();
  assert.deepEqual(b.getState().values, {
    ...PREFERENCE_DEFAULTS,
    theme_preset: "energy-green",
    font_zh: "wenkai",
    font_size: "small",
    sidebar_width: 320,
  });
});

test("暂时读不到存储时不以默认值回写，恢复后重试只保存本页改动", (t) => {
  const { a, b, localStorage, storage } = preferencePages(t);
  b.getState().setPreference("theme_preset", "energy-green");
  const saved = storage.get(GUEST_PREFERENCES_KEY);
  const denied = t.mock.method(localStorage, "getItem", () => {
    throw new Error("模拟读取失败");
  });
  a.getState().setPreference("sidebar_width", 195);
  a.getState().refresh();
  a.getState().flush();
  assert.equal(a.getState().failed, true);
  assert.equal(a.getState().values.sidebar_width, 195);
  assert.equal(storage.get(GUEST_PREFERENCES_KEY), saved);
  denied.mock.restore();
  a.getState().flush();
  assert.equal(a.getState().failed, false);
  b.getState().refresh();
  assert.equal(b.getState().values.theme_preset, "energy-green");
  assert.equal(b.getState().values.sidebar_width, 195);
});

test("存储为空时可正常保存，损坏记录只允许明确恢复全部设置覆盖", (t) => {
  const { a, b, storage } = preferencePages(t);
  storage.clear();
  a.getState().setPreference("sidebar_width", 195);
  b.getState().refresh();
  assert.equal(b.getState().values.theme_preset, "government-blue");
  assert.equal(b.getState().values.sidebar_width, 195);
  storage.set(GUEST_PREFERENCES_KEY, "{");
  a.getState().resetPreferences(["font_size"]);
  assert.equal(a.getState().failed, true);
  assert.equal(storage.get(GUEST_PREFERENCES_KEY), "{");
  a.getState().resetPreferences();
  assert.equal(a.getState().failed, false);
  assert.equal(storage.get(GUEST_PREFERENCES_KEY), JSON.stringify(PREFERENCE_DEFAULTS));
});

test("发电计划完成率按整数电量计算，百分数恰逢半分位向上取整", () => {
  const sample = { stationId: "S1", month: "2026-11", days: [], planKwh: 5_616_000 };
  assert.equal(reconcile({ ...sample, actualKwh: 5_460_156 }).rate, 97.23);
  assert.equal(reconcile({ ...sample, actualKwh: 5_460_155 }).rate, 97.22);
  assert.equal(reconcile({ ...sample, actualKwh: 1, planKwh: 32 }).rate, 3.13);
});
