import {
  layoutChanges,
  matchesMenuReadback,
  matchesMenuSave,
  menuCatalog,
  menuRows,
  moveMenu,
} from "../src/app/dashboard/organization/menu-layout";
import {
  type LayoutNode,
  type MenuLayout,
  type MenuRevision,
  menuPayload,
  menuProjection,
  sameLayout,
} from "../src/app/dashboard/organization/menu-navigation";
import type { Directory, ProfileRole } from "../src/app/dashboard/organization/organization";
import assert from "node:assert/strict";
import { test } from "node:test";

function group(id: string, sort: number): LayoutNode {
  return { id, name: id, parentId: null, sort, actions: {}, component: null, enabled: true };
}
const energy = group("energy", 1);
const work = group("work", 2);
const daily = {
  ...group("daily", 1),
  parentId: energy.id,
  component: "daily",
  actions: { "daily.read": "查看日报", "daily.edit": "填报", "daily.export": "导出" },
};
const monthly = {
  ...group("monthly", 2),
  parentId: energy.id,
  component: "reports",
  actions: { "monthly.read": "查看月报" },
};
const tasks = { ...group("tasks", 1), parentId: work.id, component: "tasks", actions: { "inspection.read": "查看" } };
const initial = [energy, daily, monthly, work, tasks];
const data = { stationId: "S1", menus: initial.map(({ enabled: _state, ...menu }) => menu), version: 19 } as Directory;
const role = { id: "S1-R-OPS", permissions: ["daily.read", "daily.edit", "monthly.read"] } as ProfileRole;

test("停用只命中停用节点和上级路径，与岗位、名称、动作标识相交", () => {
  const nodes = initial.map((item) => ({ ...item, enabled: !["monthly", "tasks"].includes(item.id) }));
  const before = structuredClone(nodes);
  const map = new Map(nodes.map((node) => [node.id, node]));
  const select = (keyword: string, status = "disabled", descending = false) => {
    const menus = menuCatalog(nodes, role);
    return menuRows(menus, map, { keyword, status, descending, collapsed: ["energy"] });
  };
  const wanted = [
    ["energy", true],
    ["monthly", false],
  ];
  for (const keyword of ["", "月报", "monthly.READ", " reports ", "ENERGY"]) {
    assert.deepEqual(
      select(keyword).map(({ item, pathOnly }) => [item.id, pathOnly]),
      wanted,
    );
  }
  for (const keyword of ["日报", "daily.export", "inspection.read", "tasks"]) {
    assert.deepEqual(select(keyword), []);
  }
  assert.deepEqual(select("查看月报", "enabled"), []);
  assert.deepEqual(
    select("", "enabled").map(({ item }) => item.id),
    ["energy", "daily"],
  );
  assert.deepEqual(
    select("", "all").map(({ item }) => item.id),
    ["energy"],
  );
  assert.deepEqual(
    select("energy", "all", true).map(({ item }) => item.id),
    ["energy", "monthly", "daily"],
  );
  assert.deepEqual(nodes, before);
});

test("节点启用与上级停用可以同时存在，预览和目录各自按原规则核算", () => {
  const nodes = initial.map((item) => ({ ...item, enabled: item.id !== "energy" }));
  const map = new Map(nodes.map((node) => [node.id, node]));
  const choices = { keyword: "", status: "enabled", descending: true, collapsed: ["energy"] };
  const visible = menuRows(menuCatalog(nodes, role), map, choices);
  assert.deepEqual(
    visible.map(({ item, pathOnly }) => [item.id, pathOnly]),
    [
      ["energy", true],
      ["monthly", false],
      ["daily", false],
    ],
  );
  assert.equal("daily.export" in visible[2].item.actions, false);
  assert.deepEqual(menuProjection(nodes, role), []);
  assert.deepEqual(
    menuRows(nodes, map, { ...choices, status: "disabled" }).map(({ item }) => item.id),
    ["energy"],
  );
});

test("旧目录缺少状态时保留名称查找，不能推定启用或停用", () => {
  const options = { keyword: "日报", collapsed: [], descending: false };
  const legacy = data.menus;
  const filtered = (status: string) => menuRows(legacy, new Map(), { ...options, status });
  assert.deepEqual(
    filtered("all").map(({ item }) => item.id),
    ["energy", "daily"],
  );
  assert.deepEqual(filtered("disabled"), []);
  assert.deepEqual(filtered("enabled"), []);
});
const moved = moveMenu(initial, daily.id, work.id, 1);
const draft = moved.map((node) => (node.id === energy.id ? { ...node, enabled: false } : node));
const first: MenuLayout = {
  stationId: "S1",
  version: 1,
  fictional: true,
  applied: false,
  nodes: initial,
  savedAt: null,
};
const second: MenuLayout = { ...first, version: 2, nodes: draft, savedAt: "2026-12-01T08:30:00+08:00" };
const third: MenuLayout = { ...first, version: 3, savedAt: "2026-12-01T08:31:00+08:00" };
function revision(before: MenuLayout, after: MenuLayout): MenuRevision {
  assert.ok(after.savedAt);
  return {
    stationId: "S1",
    fictional: true,
    applied: false,
    version: after.version,
    at: after.savedAt,
    before: before.nodes,
    after: after.nodes,
  };
}

test("虚构菜单跨组移动，旧组补位、新组顺移、顺序与筛选互不影响", () => {
  assert.deepEqual(
    menuPayload(1, moved).nodes.map((node) => [node.id, node.parentId, node.sort]),
    [
      ["energy", null, 1],
      ["monthly", "energy", 1],
      ["work", null, 2],
      ["daily", "work", 1],
      ["tasks", "work", 2],
    ],
  );
  assert.deepEqual(
    layoutChanges(initial, draft).map((row) => row.id),
    ["energy", "monthly", "daily", "tasks"],
  );
  assert.equal(daily.parentId, energy.id);
  assert.equal(monthly.sort, 2);
  assert.ok(sameLayout(moveMenu(moved, daily.id, energy.id, 1), initial));
  const saved = structuredClone(draft);
  const directory = menuCatalog(draft, role);
  directory.reverse();
  assert.deepEqual(draft, saved);
});

test("组移动携带整组，允许空分组，同组变更、跨组插入末位都保持连续", () => {
  const reordered = moveMenu(initial, work.id, null, 1);
  assert.deepEqual(
    reordered.map((node) => node.id),
    ["work", "tasks", "energy", "daily", "monthly"],
  );
  assert.deepEqual(
    moveMenu(initial, daily.id, energy.id, 2).map((node) => node.id),
    ["energy", "monthly", "daily", "work", "tasks"],
  );
  const empty = moveMenu(moved, monthly.id, work.id, 3);
  assert.deepEqual(
    empty.map((node) => node.id),
    ["energy", "work", "daily", "tasks", "monthly"],
  );
  assert.ok(matchesMenuSave({ ...second, nodes: empty }, data, first, empty));
  assert.deepEqual(
    menuProjection(empty).map((node) => node.id),
    ["work", "daily", "tasks", "monthly"],
  );
  assert.deepEqual(moveMenu(empty, tasks.id, energy.id, 1)[1], { ...tasks, parentId: energy.id });
});

test("拒绝把组降为入口、把入口升为组、非法上级、越界位置和未知编号", () => {
  for (const [id, parent, sort] of [
    ["absent", work.id, 1],
    [energy.id, work.id, 1],
    [daily.id, null, 1],
    [daily.id, monthly.id, 1],
    [daily.id, "absent", 1],
    [daily.id, work.id, 0],
    [daily.id, work.id, 3],
    [work.id, null, 1.5],
  ] as const)
    assert.equal(moveMenu(initial, id, parent, sort), initial);
});

test("停用上级保留入口开关和完整岗位动作，预览隐藏空组并保留原序号", () => {
  assert.deepEqual(
    menuCatalog(draft, role).map((node) => node.id),
    ["energy", "monthly", "work", "daily"],
  );
  assert.deepEqual(
    menuProjection(draft, role).map((node) => node.id),
    ["work", "daily"],
  );
  assert.deepEqual(Object.keys(menuProjection(draft, role)[1].actions), ["daily.read", "daily.edit"]);
  assert.equal(draft.find((node) => node.id === monthly.id)?.enabled, true);
  const hidden = draft.map((node) => (node.id === daily.id ? { ...node, enabled: false } : node));
  assert.deepEqual(menuProjection(hidden, role), []);
  assert.equal(menuProjection(hidden)[1].sort, 2);
  assert.equal(menuCatalog(hidden).length, initial.length);
});

test("提交只认本站菜单下一版本及完整布局，不能拿组织版本、固定字段变化或错误位置作回执", () => {
  assert.ok(matchesMenuSave(second, data, first, draft));
  for (const result of [
    null,
    { ...second, version: data.version },
    { ...second, stationId: "S2" },
    { ...second, applied: true },
    { ...second, nodes: moved },
    { ...second, nodes: moveMenu(draft, "daily", "work", 2) },
    { ...second, nodes: draft.map((node) => (node.id === "daily" ? { ...node, component: "other" } : node)) },
  ])
    assert.equal(matchesMenuSave(result, data, first, draft), false);
});

test("恢复初版新增版本，重读逐版核对。后续相同内容不代替原提交", () => {
  const saved = revision(first, second);
  const restored = revision(second, third);
  const history = [restored, saved];
  assert.ok(matchesMenuReadback(third, history, data, second, initial));
  assert.ok(matchesMenuReadback(third, history, data, first, draft, second));
  assert.ok(!matchesMenuReadback(third, history, data, first, initial));
  assert.ok(!matchesMenuReadback(third, history, data, first, draft, { ...second, savedAt: third.savedAt }));
  assert.ok(!matchesMenuReadback(third, [restored], data, second, initial));
  assert.ok(!matchesMenuReadback(third, [{ ...restored, stationId: "S2" }, saved], data, second, initial));
  assert.ok(!matchesMenuReadback(third, history, data, { ...second, nodes: moved }, initial));
});
