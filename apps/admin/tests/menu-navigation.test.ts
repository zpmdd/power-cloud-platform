import {
  isMenuHistory,
  isMenuLayout,
  isMenuNavigation,
  type LayoutNode,
  type MenuLayout,
  type MenuRevision,
  menuPayload,
  menuProjection,
  sameLayout,
} from "../src/app/dashboard/organization/menu-navigation";
import type { Directory, Menu, ProfileRole } from "../src/app/dashboard/organization/organization";
import assert from "node:assert/strict";
import { test } from "node:test";

const role: ProfileRole = {
  id: "S1-R-OPS",
  name: "虚构日报岗",
  code: "OPS",
  assignable: true,
  scope: "SELF",
  departmentIds: [],
  createdAt: "2026-10-01T00:00:00+08:00",
  permissions: ["daily.read", "daily.edit", "monthly.read"],
};
function group(id: string, sort: number): Menu {
  return { id, name: id, parentId: null, component: null, actions: {}, sort };
}
function entry(id: string, parentId: string, sort: number, actions: Menu["actions"]): Menu {
  return { id, name: id, parentId, component: id, sort, actions };
}
const catalog = [
  group("energy", 1),
  entry("daily", "energy", 1, { "daily.read": "查看", "daily.edit": "填报", "daily.export": "导出" }),
  entry("monthly", "energy", 2, { "monthly.read": "查看" }),
  group("work", 2),
  entry("tasks", "work", 1, { "inspection.read": "查看" }),
];
const directory = { stationId: "S1", menus: catalog } as Directory;
const initial = catalog.map((item) => ({ ...item, enabled: true }));
const moved: LayoutNode[] = [
  { ...initial[0], enabled: false },
  { ...initial[2], sort: 1 },
  initial[3],
  { ...initial[1], parentId: "work" },
  { ...initial[4], sort: 2 },
];
const v1: MenuLayout = { stationId: "S1", applied: false, fictional: true, version: 1, savedAt: null, nodes: initial };
const stamp = "2026-12-01T08:30:00+08:00";
const v2: MenuLayout = { ...v1, version: 2, savedAt: stamp, nodes: moved };
const change: MenuRevision = {
  stationId: "S1",
  fictional: true,
  applied: false,
  version: 2,
  at: stamp,
  before: initial,
  after: moved,
};

test("导航按新组和次序显示，保留入口开关，只列该岗位的动作", () => {
  const copy = structuredClone(moved);
  const result = menuProjection([...moved].reverse(), role);
  assert.deepEqual(result, [
    catalog[3],
    { ...catalog[1], parentId: "work", actions: { "daily.read": "查看", "daily.edit": "填报" } },
  ]);
  assert.deepEqual(
    menuProjection(moved).map((n) => n.id),
    ["work", "daily", "tasks"],
  );
  assert.equal(menuProjection(moved, { ...role, permissions: ["inspection.read"] })[1].sort, 2);
  assert.deepEqual(
    menuProjection(
      moved.map((n) => (n.id === "daily" ? { ...n, enabled: false } : n)),
      role,
    ),
    [],
  );
  assert.deepEqual(menuProjection(moved, { ...role, permissions: [] }), []);
  assert.deepEqual(copy, moved);
  const body = menuPayload(2, moved);
  assert.equal(body.version, 2);
  assert.deepEqual(body.nodes[3], { id: "daily", parentId: "work", sort: 1, enabled: true });
});

test("方案核站、版本、固定元数据、完整集合及连续树序", () => {
  assert.ok(isMenuLayout(v1, directory));
  assert.ok(isMenuLayout(v2, directory));
  const reorderedActions = structuredClone(moved);
  reorderedActions[3].actions = Object.fromEntries(Object.entries(moved[3].actions).reverse());
  assert.ok(sameLayout(moved, reorderedActions));
  assert.ok(!sameLayout(moved, initial));
  for (const bad of [
    { version: 1 },
    { version: true },
    { version: 2.5 },
    { version: 0 },
    { savedAt: "" },
    { savedAt: null },
    { savedAt: "无时间" },
    { applied: true },
    { fictional: false },
    { stationId: "S2" },
    { nodes: [] },
    { nodes: moved.slice(1) },
    { nodes: [...moved].reverse() },
  ]) {
    assert.equal(isMenuLayout({ ...v2, ...bad }, directory), false);
  }
  assert.equal(isMenuLayout({ ...v1, nodes: moved }, directory), false);
  for (const bad of [
    { enabled: 1 },
    { sort: 0 },
    { sort: 2 },
    { id: "tasks" },
    { name: "其它" },
    { component: "tasks" },
    { parentId: "energy" },
    { parentId: null },
    { actions: [] },
    { actions: { "daily.read": "查看" } },
  ]) {
    const nodes = moved.map((n) => (n.id === "daily" ? { ...n, ...bad } : n));
    assert.equal(isMenuLayout({ ...v2, nodes }, directory), false);
  }
});

test("导航回执逐项核岗位、动作、排序和版本，停用与无权时可为空", () => {
  const result = {
    stationId: "S1",
    applied: false,
    fictional: true,
    version: 2,
    roleId: role.id,
    nodes: menuProjection(moved, role),
  };
  assert.ok(isMenuNavigation(result, v2, role));
  assert.equal(isMenuNavigation({ ...result }, v2), false);
  for (const bad of [
    { stationId: "S2" },
    { version: 3 },
    { roleId: null },
    { nodes: menuProjection(moved) },
    { nodes: [...result.nodes].reverse() },
    { nodes: [null, null] },
    { nodes: [] },
  ]) {
    assert.ok(!isMenuNavigation({ ...result, ...bad }, v2, role));
  }
  assert.ok(isMenuNavigation({ ...result, nodes: [] }, v2, { ...role, permissions: [] }));
});

test("历史只接受从内置初版逐次连接到当前方案的快照，回用旧方案另增版本", () => {
  const restore = { ...change, version: 3, before: moved, after: initial };
  const v3 = { ...v2, nodes: initial, version: 3 };
  assert.ok(isMenuHistory([], v1, directory));
  assert.ok(isMenuHistory([change], v2, directory));
  assert.ok(isMenuHistory([restore, change], v3, directory));
  const other = initial.map((node, i) => (i === 0 ? { ...node, enabled: false } : node));
  for (const history of [
    [change],
    [restore, restore],
    [change, restore],
    [restore, { ...change, before: other }],
    [{ ...restore, before: other }, change],
    [{ ...restore, after: moved }, change],
    [restore, { ...change, stationId: "S2" }],
    [{ ...restore, at: "2026-12-01T09:30:00+08:00" }, change],
    [restore, null],
  ]) {
    assert.equal(isMenuHistory(history, v3, directory), false);
  }
});
