import {
  distinctTabs,
  initialWorkspace,
  tabGroups,
  visit,
} from "../src/app/dashboard/_components/workspace/navigation";
import { chineseFontOptions } from "../src/lib/fonts/options";
import { allowedActions, type Energy, reconcile, timestamp, validReading } from "../src/lib/power";
import {
  GUEST_PREFERENCES_KEY,
  normalizePreferences,
  PREFERENCE_DEFAULTS,
} from "../src/lib/preferences/preferences-config";
import { THEME_PRESET_OPTIONS, themeMode } from "../src/lib/preferences/theme";
import { ThemeBootScript } from "../src/scripts/theme-boot";
import { createPreferencesStore } from "../src/stores/preferences/preferences-store";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";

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

test("三套主题各自决定明暗，新用户默认海岳蓝大字号全宽", () => {
  assert.deepEqual(
    THEME_PRESET_OPTIONS.map(({ value, label }) => [value, label, themeMode(value)]),
    [
      ["haiyue-blue", "海岳蓝", "light"],
      ["spruce-green", "云杉青", "light"],
      ["obsidian-blue", "曜石蓝", "dark"],
    ],
  );
  assert.equal(PREFERENCE_DEFAULTS.theme_preset, "haiyue-blue");
  assert.equal(PREFERENCE_DEFAULTS.font_size, "large");
  assert.equal(PREFERENCE_DEFAULTS.content_layout, "full-width");
});

test("默认中文优先随包可变黑体，保留系统黑体、宋体和楷体选择", () => {
  const defaults = normalizePreferences({});
  assert.equal(defaults.font_zh, "notoSansSC");
  const font = chineseFontOptions.find(({ key }) => key === defaults.font_zh);
  assert.deepEqual(font?.family.split(", ").slice(0, 3), [
    '"Noto Sans SC Variable"',
    '"Microsoft YaHei UI"',
    '"Microsoft YaHei"',
  ]);
  for (const font_zh of ["system", "notoSerifSC", "wenkai"]) {
    assert.equal(normalizePreferences({ ...defaults, font_zh }).font_zh, font_zh);
  }
});

test("迁移旧配色及原显示模式只更新主题，保留独立字体、宽度与布局", () => {
  const saved = { font_size: "medium", font_zh: "wenkai", sidebar_width: 196, content_layout: "centered" };
  for (const theme_preset of ["government-blue", "energy-green", "default", "brutalist", "soft-pop", "tangerine"]) {
    for (const theme_mode of ["dark", "light", "system"]) {
      assert.deepEqual(normalizePreferences({ ...saved, theme_preset, theme_mode }), {
        ...PREFERENCE_DEFAULTS,
        ...saved,
      });
    }
  }
  for (const raw of [null, undefined, {}, { theme_preset: "" }, { theme_preset: ["default"] }]) {
    assert.equal(normalizePreferences(raw).theme_preset, "haiyue-blue");
  }
  assert.equal(normalizePreferences({ sidebar_width: 500 }).sidebar_width, 236);
});

function preferencePages(t: TestContext) {
  const storage = new Map([[GUEST_PREFERENCES_KEY, JSON.stringify({ theme_preset: "default", theme_mode: "dark" })]]);
  const attributes = new Map([["data-theme-mode", "light"]]);
  const classes = new Set<string>();
  const documentElement = {
    getAttribute: attributes.get.bind(attributes),
    setAttribute: attributes.set.bind(attributes),
    style: { colorScheme: "light" },
    classList: {
      contains: (name: string) => classes.has(name),
      add: (name: string) => classes.add(name),
      remove: (name: string) => classes.delete(name),
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
    },
  };
  const localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: storage.set.bind(storage) };
  Object.assign(globalThis, {
    document: { documentElement },
    window: { localStorage },
    requestAnimationFrame: (callback: FrameRequestCallback) => callback(0),
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
  });
  const a = createPreferencesStore();
  const b = createPreferencesStore();
  a.getState().refresh();
  b.getState().refresh();
  return { a, b, attributes, storage, localStorage, classes, style: documentElement.style };
}

test("首屏脚本按有效主题直接设置明暗，旧模式不影响字号和主题", (t) => {
  const { attributes, storage, localStorage, classes, style } = preferencePages(t);
  const script = ThemeBootScript({ useGuest: true }).props.dangerouslySetInnerHTML.__html;
  for (const [theme_preset, theme_mode, expected, mode] of [
    ["obsidian-blue", "light", "obsidian-blue", "dark"],
    ["spruce-green", "dark", "spruce-green", "light"],
    ["government-blue", "system", "haiyue-blue", "light"],
  ]) {
    attributes.set("data-theme-preset", PREFERENCE_DEFAULTS.theme_preset);
    attributes.set("data-font-zh", PREFERENCE_DEFAULTS.font_zh);
    storage.set(
      GUEST_PREFERENCES_KEY,
      JSON.stringify({ theme_preset, theme_mode, font_size: "medium", font_zh: "system" }),
    );
    runInNewContext(script, { document, localStorage });
    assert.equal(attributes.get("data-theme-preset"), expected);
    assert.equal(attributes.get("data-theme-mode"), mode);
    assert.equal(attributes.get("data-font-size"), "medium");
    assert.equal(attributes.get("data-font-zh"), "system");
    assert.equal(classes.has("dark"), mode === "dark");
    assert.equal(style.colorScheme, mode);
  }
});

test("三主题跨页切换同步明暗，恢复字体与恢复全部设置各自保留正确范围", (t) => {
  const { a, b, attributes, storage, classes, style } = preferencePages(t);
  const { refresh, setPreference, resetPreferences } = a.getState();
  assert.equal(attributes.get("data-theme-preset"), "haiyue-blue");
  assert.equal(attributes.get("data-font-size"), "large");
  assert.equal(attributes.get("data-content-layout"), "full-width");
  setPreference("font_size", "small");
  setPreference("content_layout", "centered");
  setPreference("font_zh", "system");
  setPreference("theme_preset", "spruce-green");
  refresh();
  assert.equal(a.getState().values.theme_preset, "spruce-green");
  assert.equal(attributes.get("data-font-size"), "small");
  assert.equal(attributes.get("data-content-layout"), "centered");
  assert.equal(attributes.get("data-font-zh"), "system");
  resetPreferences(["font_zh", "font", "font_latin_mode", "font_size"]);
  assert.equal(attributes.get("data-font-zh"), "notoSansSC");
  assert.equal(attributes.get("data-font-size"), "large");
  assert.equal(attributes.get("data-theme-preset"), "spruce-green");
  assert.equal(attributes.get("data-content-layout"), "centered");
  setPreference("font_zh", "notoSerifSC");
  setPreference("theme_preset", "obsidian-blue");
  b.getState().refresh();
  assert.equal(b.getState().resolvedThemeMode, "dark");
  assert.equal(attributes.get("data-theme-preset"), "obsidian-blue");
  assert.equal(classes.has("dark"), true);
  assert.equal(style.colorScheme, "dark");
  resetPreferences();
  b.getState().refresh();
  assert.equal(b.getState().resolvedThemeMode, "light");
  assert.equal(classes.has("dark"), false);
  assert.equal(style.colorScheme, "light");
  assert.equal(attributes.get("data-theme-preset"), "haiyue-blue");
  assert.equal(attributes.get("data-font-size"), "large");
  assert.equal(attributes.get("data-content-layout"), "full-width");
  assert.equal(attributes.get("data-font-zh"), "notoSansSC");
  assert.equal(storage.get(GUEST_PREFERENCES_KEY), JSON.stringify(PREFERENCE_DEFAULTS));
});

test("跨页通知迟到时保留其他页的配色、宽度和字号，局部重置只改指定项", (t) => {
  const { a, b } = preferencePages(t);
  const first = a.getState();
  const second = b.getState();
  first.setPreference("theme_preset", "spruce-green");
  second.setPreference("sidebar_width", 207);
  first.refresh();
  assert.equal(a.getState().values.theme_preset, "spruce-green");
  assert.equal(a.getState().values.sidebar_width, 207);
  second.setPreference("font_size", "medium");
  first.setPreference("theme_preset", "obsidian-blue");
  assert.equal(a.getState().values.font_size, "medium");
  second.resetPreferences(["font_size"]);
  first.refresh();
  assert.equal(a.getState().values.font_size, "large");
  assert.deepEqual(a.getState().values, { ...PREFERENCE_DEFAULTS, theme_preset: "obsidian-blue", sidebar_width: 207 });
  first.setPreference("theme_preset", "spruce-green");
  second.setPreference("theme_preset", "haiyue-blue");
  first.refresh();
  assert.equal(a.getState().values.theme_preset, "haiyue-blue");
});

test("禁写时保留本页改动，通知和重试分别合并其他页的最新值", (t) => {
  const { a, b, localStorage } = preferencePages(t);
  const denied = t.mock.method(localStorage, "setItem", () => {
    throw new Error("模拟存储已满");
  });
  a.getState().setPreference("theme_preset", "spruce-green");
  a.getState().setPreference("font_zh", "wenkai");
  denied.mock.restore();
  b.getState().setPreference("sidebar_width", 320);
  a.getState().refresh();
  assert.equal(a.getState().failed, true);
  assert.equal(a.getState().values.theme_preset, "spruce-green");
  assert.equal(a.getState().values.sidebar_width, 320);
  b.getState().setPreference("font_size", "small");
  a.getState().flush();
  assert.equal(a.getState().failed, false);
  b.getState().refresh();
  assert.deepEqual(b.getState().values, {
    ...PREFERENCE_DEFAULTS,
    theme_preset: "spruce-green",
    font_zh: "wenkai",
    font_size: "small",
    sidebar_width: 320,
  });
});

test("暂时读不到存储时不以默认值回写，恢复后重试只保存本页改动", (t) => {
  const { a, b, localStorage, storage } = preferencePages(t);
  b.getState().setPreference("theme_preset", "spruce-green");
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
  assert.equal(b.getState().values.theme_preset, "spruce-green");
  assert.equal(b.getState().values.sidebar_width, 195);
});

test("存储为空时可正常保存，损坏记录只允许明确恢复全部设置覆盖", (t) => {
  const { a, b, storage } = preferencePages(t);
  storage.clear();
  a.getState().setPreference("sidebar_width", 195);
  b.getState().refresh();
  assert.equal(b.getState().values.theme_preset, "haiyue-blue");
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
