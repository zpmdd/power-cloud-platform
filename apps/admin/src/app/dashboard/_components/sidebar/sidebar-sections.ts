import type { Page, PageGroup } from "../workspace/navigation";

export type Directory = { id: string; label: string; children: Page[] };

// 只索引已授权的完整地址。定制菜单的同名页与同路径分栏保持独立。
export function sidebarSections(groups: PageGroup[], page?: Page, detail?: string) {
  const home = groups.find(({ id }) => id === "work-home")?.items[0];
  const roots: Directory[] = [];
  const paths = new Map<string, { item: Page; parents: Directory[]; related?: Page }>();
  if (home) paths.set(home.url, { item: home, parents: [] });
  for (const { id, label, items, alternates } of groups) {
    if (id === "work-home" || !items.length) continue;
    const root = { id, label, children: items };
    roots.push(root);
    for (const item of items) {
      const variants = alternates?.filter(({ alternateOf }) => alternateOf === item.id) ?? [];
      // 月年、周月由报表自身切换，同一组周期视图共用一个关联模块。
      const related = variants.find((variant) => !variant.id.startsWith("work-"));
      const path = { item, parents: [root], related };
      paths.set(item.url, path);
      for (const variant of variants) paths.set(variant.url, path);
    }
  }
  const match = paths.get(detail ?? page?.url ?? "");
  const returning = !!match?.related && match.related.url === page?.url;
  return {
    home,
    roots,
    current: match?.item,
    pathTitle: returning ? page.title : match?.item.title,
    related: !detail && match?.related ? { target: returning ? match.item : match.related, returning } : undefined,
    parents: match?.parents ?? [],
    contextFor: (item: Page) => paths.get(item.url)?.parents[0]?.label ?? "",
  };
}

// 分栏可以浏览非当前页的目录。授权变化后只在剩余分组中选择。
export function indexedRoot(roots: Directory[], parents: Directory[], browsing?: string) {
  const find = (id?: string) => roots.find((root) => root.id === id);
  return find(browsing) ?? find(parents[0]?.id) ?? roots[0];
}

// 仅换页时自动展开当前路径，保留手动打开的其他目录。
export function expandPath(open: string[], parents: Directory[]) {
  return [...new Set([...open, ...parents.map(({ id }) => id)])];
}
