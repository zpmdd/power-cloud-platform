import type { Page, PageGroup } from "../workspace/navigation";

export type Directory = { id: string; label: string; children: (Directory | Page)[] };

// 只组织已获授权的页面。定制菜单保留应用时的层级、标题和顺序。
export function sidebarSections(groups: PageGroup[], page?: Page, detail?: string) {
  const home = groups.find(({ id }) => id === "work-home")?.items[0];
  const rest = groups.filter(({ id, items }) => id !== "work-home" && items.length);
  const system: Directory = { id: "root-system", label: "系统功能管理", children: [] };
  const production: Directory = { id: "root-production", label: "生产管理", children: [] };
  const extra: Directory = { id: "root-extra", label: "扩展功能", children: [] };
  const roots: Directory[] = [];
  const standard = rest.some(({ id }) => id.startsWith("work-"));
  for (const { id, label, items } of rest) {
    const group = { id, label, children: items };
    if (!standard) roots.push(group);
    else if (id === "work-system") system.children.push(group);
    else if (id === "work-operations") production.children.push(...items);
    else if (id.startsWith("work-production-")) production.children.push(group);
    else if (id === "aerial") extra.children.push(...items);
    else extra.children.push(group);
  }
  roots.push(...[system, production, extra].filter(({ children }) => children.length));

  // 按完整入口区分同名页面和同一路由下的不同分栏。
  const paths = new Map<string, { item: Page; parents: Directory[] }>();
  function index(node: Directory | Page, parents: Directory[]) {
    if ("url" in node) paths.set(node.url, { item: node, parents });
    else for (const child of node.children) index(child, [...parents, node]);
  }
  if (home) index(home, []);
  for (const root of roots) index(root, []);
  const match = paths.get(detail ?? page?.url ?? "");
  return {
    home,
    roots,
    current: match?.item,
    parents: match?.parents ?? [],
    contextFor: (item: Page) =>
      paths
        .get(item.url)
        ?.parents.map(({ label }) => label)
        .join(" › ") ?? "",
  };
}

// 仅换页时自动展开当前路径，保留手动打开的其他目录。
export function expandPath(open: string[], parents: Directory[]) {
  return [...new Set([...open, ...parents.map(({ id }) => id)])];
}
