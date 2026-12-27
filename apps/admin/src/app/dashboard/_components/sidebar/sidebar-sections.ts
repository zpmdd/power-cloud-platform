import { type Page, type PageGroup, shortGroupLabel } from "../workspace/navigation";

const directGroup = "work-operations";
const productionPrefix = "work-production-";

function contains(group: PageGroup, current?: Page) {
  return !!current && group.items.some(({ url }) => url === current.url);
}

// 只分配工作台已经开放的目录，首页由固定页签承载。
export function sidebarSections(groups: PageGroup[], page?: Page, preview?: string, detail?: string) {
  const current = (detail && groups.flatMap((group) => group.items).find((item) => item.url === detail)) || page;
  const system: PageGroup[] = [];
  const production: PageGroup[] = [];
  const extra: PageGroup[] = [];
  for (const group of groups) {
    if (group.id === "work-home") continue;
    if (group.id === "work-system") system.push(group);
    else if (group.id === directGroup || group.id.startsWith(productionPrefix)) production.push(group);
    else extra.push(group);
  }

  // 旧版和本机定制菜单沿用自身的层级和顺序。
  const sections = [
    { label: "系统功能管理", groups: system },
    { label: "生产管理", groups: production },
    { label: "扩展功能", groups: extra },
  ].filter((section) => section.groups.length);
  const active =
    sections.find(({ label }) => label === preview) ??
    sections.find((section) => section.groups.some((group) => contains(group, current))) ??
    sections[0];
  return {
    labels: system.length || production.length ? sections.map(({ label }) => label) : [],
    current,
    selected: active?.label,
    groups: active?.groups ?? [],
  };
}

// 仅默认生产目录的这次切换联动收起旧组，手动重开后解除，不改工作台的折叠偏好。
export function foldedSiblingAfterOpen(rows: ReturnType<typeof sidebarRows>, id: string, previous?: string) {
  const reports = "work-production-reports";
  if (id === "work-production-safety" && rows.some((row) => row.id === reports && row.open)) return reports;
  return previous === id ? undefined : previous;
}

// 新生产目录先展示各组标题，已展开的组和当前入口继续遵循工作台的手动折叠设置。
export function sidebarRows(
  groups: PageGroup[],
  current: Page | undefined,
  folded: string[],
  expanded: string[],
  foldedSibling?: string,
) {
  return groups.map((group) => {
    const { id, label } = group;
    const active = contains(group, current);
    const direct = id === directGroup;
    const production = id.startsWith(productionPrefix);
    const initial = production && !expanded.includes(id);
    const open = direct || (id !== foldedSibling && !folded.includes(id) && (!initial || active));
    const short = production && label.startsWith("生产") ? label.slice(2, 4) : shortGroupLabel(label);
    return { ...group, active, direct, initial, open, short };
  });
}
