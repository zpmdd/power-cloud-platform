import type { Directory, Menu, ProfileRole } from "./organization";

export type LayoutNode = Menu & { enabled: boolean };
type Version = { stationId: string; fictional: true; applied: false; version: number };
export type MenuLayout = Version & { savedAt: string | null; nodes: LayoutNode[] };
export type MenuNavigation = Version & { roleId: string | null; nodes: Menu[] };
export type MenuRevision = Version & { at: string; before: LayoutNode[]; after: LayoutNode[] };

export function menuPayload(version: number, nodes: LayoutNode[]) {
  return { version, nodes: nodes.map(({ id, parentId, sort, enabled }) => ({ id, parentId, sort, enabled })) };
}

// 目录保留原始岗位动作。预览只筛减可见入口和动作，保留方案中的次序编号。
export function menuProjection(nodes: LayoutNode[], role?: ProfileRole): Menu[] {
  const allowed = role && new Set(role.permissions);
  const visible = (parent: string | null) =>
    nodes.filter((item) => item.parentId === parent && item.enabled).sort((a, b) => a.sort - b.sort);
  return visible(null).flatMap(({ enabled: _group, ...group }) => {
    const children = visible(group.id).flatMap(({ enabled: _entry, ...item }) => {
      const actions = Object.fromEntries(Object.entries(item.actions).filter(([key]) => !allowed || allowed.has(key)));
      return Object.keys(actions).length ? [{ ...item, actions }] : [];
    });
    return children.length ? [group, ...children] : [];
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function header(value: unknown, station: string): value is Version & Record<string, unknown> {
  return (
    record(value) &&
    value.stationId === station &&
    value.fictional === true &&
    value.applied === false &&
    typeof value.version === "number" &&
    Number.isSafeInteger(value.version) &&
    value.version > 0
  );
}

function matchesCatalog(node: Record<string, unknown>, original: Menu) {
  const actions = node.actions;
  return (
    node.id === original.id &&
    node.component === original.component &&
    node.name === original.name &&
    record(actions) &&
    Object.keys(actions).length === Object.keys(original.actions).length &&
    Object.entries(original.actions).every(([key, label]) => Object.hasOwn(actions, key) && actions[key] === label)
  );
}

// 回执必须完整且父先子后。入口可移动，但组和入口的身份及固定目录字段不可互换。
function validNodes(value: unknown, catalog: Menu[]): value is LayoutNode[] {
  if (!Array.isArray(value) || value.length !== catalog.length || !value.length) return false;
  const remaining = new Map(catalog.map((m) => [m.id, m]));
  let parent: string | null = null;
  let group = 0;
  let child = 0;
  for (const node of value) {
    if (!record(node) || typeof node.id !== "string" || typeof node.enabled !== "boolean") return false;
    const original = remaining.get(node.id);
    if (!original || !matchesCatalog(node, original)) return false;
    remaining.delete(node.id);
    if (original.parentId === null) {
      if (node.parentId !== null || node.sort !== ++group) return false;
      parent = node.id;
      child = 0;
    } else if (!parent || node.parentId !== parent || node.sort !== ++child) return false;
  }
  return remaining.size === 0;
}

function sameNode(a: unknown, b: Menu) {
  return record(a) && matchesCatalog(a, b) && a.parentId === b.parentId && a.sort === b.sort;
}

export function sameLayout(a: LayoutNode[], b: LayoutNode[]): boolean {
  return a.length === b.length && a.every((item, i) => sameNode(item, b[i]) && item.enabled === b[i].enabled);
}

function initial(nodes: LayoutNode[], catalog: Menu[]) {
  return nodes.length === catalog.length && nodes.every((item, i) => item.enabled && sameNode(item, catalog[i]));
}

export function isMenuLayout(value: unknown, data: Directory): value is MenuLayout {
  if (!header(value, data.stationId) || !validNodes(value.nodes, data.menus)) return false;
  return value.version === 1 ? value.savedAt === null && initial(value.nodes, data.menus) : stamp(value.savedAt);
}

export function isMenuNavigation(value: unknown, layout: MenuLayout, role?: ProfileRole): value is MenuNavigation {
  if (!header(value, layout.stationId) || value.version !== layout.version || value.roleId !== (role?.id ?? null))
    return false;
  const expected = menuProjection(layout.nodes, role);
  const nodes = value.nodes;
  return (
    Array.isArray(nodes) &&
    nodes.length === expected.length &&
    expected.every((item, i) => sameNode(nodes[i], item) && !Object.hasOwn(nodes[i], "enabled"))
  );
}

// 倒序逐版核对，最新一条必须与读取的方案一致，最早一条必须从内置全启用方案开始。
export function isMenuHistory(value: unknown, layout: MenuLayout, data: Directory): value is MenuRevision[] {
  if (!isMenuLayout(layout, data) || !Array.isArray(value) || value.length !== layout.version - 1) return false;
  let after = layout.nodes;
  for (const [index, entry] of value.entries()) {
    if (
      !header(entry, layout.stationId) ||
      entry.version !== layout.version - index ||
      !stamp(entry.at) ||
      (index === 0 && entry.at !== layout.savedAt) ||
      !validNodes(entry.after, data.menus) ||
      !sameLayout(entry.after, after) ||
      !validNodes(entry.before, data.menus) ||
      sameLayout(entry.before, after)
    )
      return false;
    after = entry.before;
  }
  return initial(after, data.menus);
}
