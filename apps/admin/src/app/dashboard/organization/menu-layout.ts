import {
  isMenuHistory,
  isMenuLayout,
  type LayoutNode,
  type MenuLayout,
  menuProjection,
  sameLayout,
} from "./menu-navigation";
import type { Directory, Menu, ProfileRole } from "./organization";

// 排序操作只使用完整方案；查询结果可能倒序，或缺少停用、折叠及其它岗位的节点。
export function moveMenu(nodes: LayoutNode[], id: string, parentId: string | null, sort: number) {
  const item = nodes.find((node) => node.id === id);
  if (!item || (item.parentId === null) !== (parentId === null)) return nodes;
  if (parentId !== null && !nodes.some((node) => node.id === parentId && node.parentId === null)) return nodes;
  const remaining = nodes.filter((node) => node.id !== id);
  const count = remaining.filter((node) => node.parentId === parentId).length;
  if (!Number.isInteger(sort) || sort < 1 || sort > count + 1) return nodes;
  const moved = { ...item, parentId };
  function siblings(parent: string | null) {
    const list = remaining.filter((node) => node.parentId === parent);
    if (parent === parentId) list.splice(sort - 1, 0, moved);
    return list.map((node, index) => ({ ...node, sort: index + 1 }));
  }
  return siblings(null).flatMap((group) => [group, ...siblings(group.id)]);
}

// 目录中按岗位核对完整动作，启停仅影响导航预览。
export function menuCatalog(nodes: LayoutNode[], role?: ProfileRole) {
  if (!role) return nodes;
  return menuProjection(
    nodes.map((item) => ({ ...item, enabled: true })),
    role,
  );
}

// menus 已按当前岗位裁剪动作。完整方案仅用来查各节点自身的启停状态。
export function menuRows(
  menus: Menu[],
  byId: ReadonlyMap<string, LayoutNode>,
  {
    keyword,
    status,
    collapsed,
    descending,
  }: {
    keyword: string;
    status: string;
    collapsed: string[];
    descending: boolean;
  },
) {
  const q = keyword.trim().toLowerCase();
  const bySort = (a: Menu, b: Menu) => (descending ? b.sort - a.sort : a.sort - b.sort);
  const matches = (item: Menu) =>
    [item.name, item.id, item.component, ...Object.entries(item.actions).flat()].join(" ").toLowerCase().includes(q);
  const inState = (item: Menu) => status === "all" || byId.get(item.id)?.enabled === (status === "enabled");
  const rows = menus
    .filter((item) => !item.parentId)
    .sort(bySort)
    .flatMap((group) => {
      const groupMatch = matches(group);
      const pathOnly = !groupMatch || !inState(group);
      const children = menus
        .filter((item) => item.parentId === group.id && inState(item) && (groupMatch || matches(item)))
        .sort(bySort);
      if (!children.length && pathOnly) return [];
      const parent = { item: group, pathOnly };
      if (!q && status === "all" && collapsed.includes(group.id)) return [parent];
      return [parent, ...children.map((item) => ({ item, pathOnly: false }))];
    });
  return rows;
}

export function layoutChanges(before: LayoutNode[], after: LayoutNode[]) {
  const labels = new Map(after.map((node) => [node.id, node.name]));
  const previous = new Map(before.map((node) => [node.id, node]));
  const describe = (node: LayoutNode) =>
    `${node.parentId ? labels.get(node.parentId) : "根层"} · 第 ${node.sort} 位 · ${node.enabled ? "启用" : "停用"}`;
  return after.flatMap((node) => {
    const old = previous.get(node.id);
    if (!old || (old.enabled === node.enabled && old.sort === node.sort && old.parentId === node.parentId)) return [];
    return [{ id: node.id, name: node.name, before: describe(old), after: describe(node) }];
  });
}

export function matchesMenuSave(
  value: unknown,
  data: Directory,
  base: MenuLayout,
  nodes: LayoutNode[],
): value is MenuLayout {
  return isMenuLayout(value, data) && value.version === base.version + 1 && sameLayout(value.nodes, nodes);
}

// 重读时可能已有更新的方案，只核对本次应产生的那一版，不能拿后续相同布局认领本次写入。
export function matchesMenuReadback(
  latest: MenuLayout,
  history: unknown,
  data: Directory,
  base: MenuLayout,
  nodes: LayoutNode[],
  receipt?: MenuLayout,
) {
  if (!isMenuHistory(history, latest, data)) return false;
  const entry = history.find((item) => item.version === base.version + 1);
  return (
    !!entry &&
    (!receipt || entry.at === receipt.savedAt) &&
    sameLayout(entry.before, base.nodes) &&
    sameLayout(entry.after, nodes)
  );
}
