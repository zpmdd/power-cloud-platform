import { ClipboardCheck, FolderTree, ListTree, ShieldCheck, UserCog } from "lucide-react";

import type { Role } from "@/lib/power";

import { isMenuLayout, isMenuNavigation, type MenuLayout, menuProjection } from "../../organization/menu-navigation";
import type { Directory } from "../../organization/organization";
import {
  defaultGroups,
  organizationTopics,
  type Page,
  type PageGroup,
  pageFor,
  pages,
  pathOf,
  type WorkspaceState,
} from "./navigation";

// 只使用已注册的工作台路由。服务的组件标识不是 URL，组编号也可能与其他页面同名。
const destinations = new Map<string, { route: string; section?: string; icon?: Page["icon"]; short?: string }>([
  ["organization/users", { route: "organization", section: "users", short: "用户" }],
  ["organization/roles", { route: "organization", section: "roles", short: "角色", icon: UserCog }],
  ["organization/menus", { route: "organization", section: "menus", short: "菜单", icon: ListTree }],
  ["organization/departments", { route: "organization", section: "departments", short: "部门", icon: FolderTree }],
  ["organization/grants", { route: "organization", section: "grants", short: "授权", icon: ShieldCheck }],
  ["production/requests", { route: "production", section: "requests", short: "预审", icon: ClipboardCheck }],
  ["production/tasks", { route: "production", section: "tasks" }],
  ["stations", { route: "stations" }],
  ["assets", { route: "assets", short: "台账" }],
  ["devices", { route: "devices", short: "登记" }],
  ["daily", { route: "daily" }],
  ["reports", { route: "reports", short: "月报" }],
  ["plans", { route: "plans" }],
  ["tasks", { route: "tasks", short: "巡审" }],
]);

function entry(component: string, title: string, group: string): Page | undefined {
  const target = destinations.get(component);
  if (!target) return;
  const page = pages.find(({ id }) => id === target.route);
  if (!page) return;
  // 共享路由只索引本入口的主题，防止已停用的同页分栏通过别名重新出现。
  let topics = page.topics;
  const section = organizationTopics.get(component);
  if (section) topics = [section.split(" ")];
  else if (component === "production/requests" || component === "production/tasks") {
    const requests = component === "production/requests";
    topics = topics.filter(([topic]) => (topic === "执行前预审") === requests);
    if (requests) topics = topics.map((words) => [...words, "生产任务审核"]);
  } else if (component === "devices") {
    // 清单页承接台账详情，登记页仍可从原台账名称找到导入入口。
    topics = topics.map((words) => words.filter((word) => !/^设备台[账帐](详情)?$/.test(word)));
  } else if (page.title !== title) topics = [[page.title], ...topics];
  return {
    ...page,
    id: component,
    group,
    title,
    short: target.short ?? page.short,
    icon: target.icon ?? page.icon,
    topics,
    keywords: topics.flat().join(" "),
    url: target.section ? `${page.url}?menu=${target.section}` : page.url,
  };
}

export function workspaceGroups(layout: MenuLayout): PageGroup[] {
  const managed = new Set(
    layout.nodes.flatMap(({ component }) => {
      const target = component && destinations.get(component);
      return target ? [target.route] : [];
    }),
  );
  const groups: PageGroup[] = [];
  for (const item of menuProjection(layout.nodes)) {
    if (item.parentId === null) {
      groups.push({ id: `menu-${item.id}`, label: item.name, items: [] });
      continue;
    }
    const parent = groups.at(-1);
    if (parent && item.component) {
      const page = entry(item.component, item.name, parent.label);
      if (page) parent.items.push(page);
    }
  }
  for (const group of defaultGroups) {
    const remaining = group.items.filter((item) => !managed.has(item.id));
    if (!remaining.length) continue;
    const label = group.id === "power" && managed.has("reports") ? "其他电量业务" : group.label;
    groups.push({ ...group, label, items: remaining.map((page) => ({ ...page, group: label })) });
  }
  return groups.filter((group) => group.items.length);
}

// 先按站点生成分组，再按登录时选择的页面过滤同一路由的所有分栏。只调整入口显示。
export function accountGroups(groups: PageGroup[], hiddenPages?: string[]): PageGroup[] {
  if (!hiddenPages?.length) return groups;
  const hidden = new Set(
    pages
      .filter(({ id }) => id !== "energy" && id !== "organization" && hiddenPages.includes(id))
      .map(({ url }) => url),
  );
  return groups
    .map((group) => ({ ...group, items: group.items.filter(({ url }) => !hidden.has(pathOf(url))) }))
    .filter((group) => group.items.length);
}

export function menuScope(station: string, role: Role, local: boolean, actorId?: string) {
  if (!station.trim() || (local && !actorId?.trim())) return;
  return `power-cloud.menu.v1.${JSON.stringify([station, role, local ? actorId : null])}`;
}

// 仅保存版本及固定目录的定位信息。永不从本机存储读取链接、人员信息或权限。
export function menuMarker(key: string, layout: MenuLayout) {
  if (layout.version <= 1 || !layout.savedAt) return;
  return JSON.stringify([
    key,
    layout.stationId,
    layout.version,
    layout.savedAt,
    layout.nodes.map(({ id, component, parentId, sort, enabled }) => [id, component, parentId, sort, enabled]),
  ]);
}

export class MenuMismatch extends Error {}

export async function verifyMenu(
  station: string,
  key: string,
  marker: string,
  read: (resource: string) => Promise<unknown>,
): Promise<MenuLayout> {
  const directory = (await read("organization")) as Directory | undefined;
  if (directory?.stationId !== station || !Array.isArray(directory.menus))
    throw new MenuMismatch("菜单目录与当前站点不符。");
  if (directory.menuLayoutEditing !== true) throw new MenuMismatch("当前服务不支持菜单方案。");
  const components = new Set<string>();
  for (const node of directory.menus) {
    if (!node || typeof node.name !== "string" || !node.name.trim())
      throw new MenuMismatch("菜单名称不完整，无法应用。");
    if (node.parentId === null && node.component === null) continue;
    if (typeof node.component !== "string" || !node.component || components.has(node.component))
      throw new MenuMismatch("菜单组件缺失或重复，无法应用。");
    components.add(node.component);
  }
  const layout = await read("organization/menu-layout");
  if (!isMenuLayout(layout, directory) || menuMarker(key, layout) !== marker)
    throw new MenuMismatch("本站菜单方案已过期或内容不符，请重读菜单方案后再应用。");
  const navigation = await read("organization/menu-layout/navigation");
  if (!isMenuNavigation(navigation, layout))
    throw new MenuMismatch("导航的站点、版本或入口不符，请重读菜单方案后再应用。");
  return layout;
}

export type Selections = Record<string, string>;
const production = "/dashboard/production";

// 搜索定位只在当前工作台消费一次。标签和最近访问保留原入口，不存搜索参数。
export type ProductionSearch = { entry: "review" | "requests"; url: string; href: string };
type ReportTab = "grid-month" | "grid-year" | "generation" | "owners";
type DeviceTab = "devices" | "aerial" | "imagery" | "report";
export type SearchTabSection = "equipment" | "safety" | "checklists" | "training" | "records" | "standards";
type RecordTab = "production" | "inspections" | "defects" | "exchange";
type NamedTab =
  | "library"
  | "plans"
  | "events"
  | "tools"
  | "inspections"
  | "hazards"
  | "catalog"
  | "monthly"
  | "records"
  | "certificates"
  | "statistics";
export type SearchTarget =
  | ProductionSearch
  | { entry: ReportTab | DeviceTab | NamedTab | RecordTab; url: string; href: string };

const reportTabs = new Map<string, ReportTab>([
  ["上网月报", "grid-month"],
  ["逐日核对", "grid-month"],
  ["月度分析与逐日核对", "grid-month"],
  ["上网年报", "grid-year"],
  ["发电量报表", "generation"],
  ["业主对照", "owners"],
]);

// 旧名和“发电量报表”共用搜索副标题，只有完整输入能指定页签。
export function reportSearch(page: Page, query: string): SearchTarget | undefined {
  if (page.id !== "reports" || page.url !== "/dashboard/reports") return;
  const entry = reportTabs.get(query.normalize("NFKC").trim());
  if (entry) return { entry, url: page.url, href: `${page.url}?menu=search-${entry}` };
}

// 只使用当前设备入口保留的完整词。定制菜单的“设备台账”可能指向另一张清单。
export function deviceSearch(page: Page, query: string): SearchTarget | undefined {
  if (page.id !== "devices" || page.url !== "/dashboard/devices") return;
  const term = query.normalize("NFKC").trim();
  const topic = page.topics.find((words) => words.includes(term))?.[0];
  if (!topic && term !== "设备登记") return;
  let entry: DeviceTab = "devices";
  if (topic === "航巡演练") entry = "aerial";
  if (topic === "影像判读") entry = "imagery";
  if (topic === "航巡报告") entry = "report";
  return { entry, url: page.url, href: `${page.url}?menu=search-${entry}` };
}

const recordTabs = new Map<string, RecordTab>([
  ["年度生产任务", "production"],
  ["年度巡检任务", "inspections"],
  ["缺陷记录", "defects"],
  ["采集与共享", "exchange"],
]);

// 只认当前入口登记的完整别名。采集类词仅切换外层页签，保留内层表单和选项。
export function recordSearch(page: Page, query: string): SearchTarget | undefined {
  if (page.id !== "records" || page.url !== "/dashboard/records") return;
  const term = query.normalize("NFKC").trim();
  const topic = page.topics.find((words) => words.includes(term))?.[0];
  const entry = topic && recordTabs.get(topic);
  if (entry) return { entry, url: page.url, href: `${page.url}?menu=search-${entry}` };
}

// 仅业务名称能切换页签。字段、周月报和模糊词仍沿用当前视图。
const namedTabs: Record<string, Partial<Record<NamedTab, string[]>>> = {
  standards: {
    library: ["巡检标准", "标准库", "巡视标准", "标准版本"],
    plans: ["巡检方案配置", "方案启停", "关联标准", "标准引用"],
  },
  equipment: { events: ["不安全事件", "安全事件"], tools: ["安全工器具管理", "安全工器具", "工器具台账"] },
  safety: {
    inspections: ["安全生产检查", "安全检查"],
    hazards: ["隐患排查治理", "安全隐患排查", "隐患治理", "隐患整改"],
  },
  checklists: {
    catalog: ["其他检查项维护", "检查项管理"],
    monthly: ["月度检查填报", "月检填报", "月度检查表"],
  },
  training: {
    records: ["培训工作填报", "培训记录", "月度培训"],
    certificates: ["安全持证管理", "证件台账", "证书管理"],
    statistics: ["持证情况统计", "持证统计", "证件统计"],
  },
};

export function namedTabSearch(page: Page, query: string): SearchTarget | undefined {
  const tabs = namedTabs[page.id];
  if (!tabs || page.url !== `/dashboard/${page.id}`) return;
  const term = query.normalize("NFKC").trim();
  const entry = (Object.keys(tabs) as NamedTab[]).find((key) => tabs[key]?.includes(term));
  if (entry) return { entry, url: page.url, href: `${page.url}?menu=search-${entry}` };
}

export function productionSearch(page: Page, topic: string): ProductionSearch | undefined {
  const review = topic === "结果审核" || topic === "生产任务审核";
  if (!review && topic !== "执行前预审") return;
  const entry = review ? "review" : "requests";
  const component = review ? "production/tasks" : "production/requests";
  if (page.id !== "production" && page.id !== component) return;
  return { entry, url: page.url, href: `${production}?menu=search-${entry}` };
}

export function searchDestination(
  target: (SearchTarget & { scope: string }) | undefined,
  href: string,
  scope: string,
  available: Page[],
) {
  if (target?.href !== href || target.scope !== scope) return;
  if (available.some((page) => page.url === target.url)) return target;
}

const initialEntries: Selections = {
  "/dashboard/organization": "/dashboard/organization?menu=users",
  "/dashboard/production": "/dashboard/production?menu=tasks",
};

export type PendingOrganizationTab = { marker: string; href: string };

// 聚焦重读时只有已核对过的同一方案仍可见。暂记最近的有效分栏，回包后再按身份、站点、版本和入口复核。
export function pendingOrganizationTab(
  marker: string | undefined,
  current: string,
  available: Page[],
  last?: PendingOrganizationTab,
): PendingOrganizationTab | undefined {
  if (!marker || available === pages) return;
  const href = `/dashboard/organization?menu=${current}`;
  if (pageFor(href, available)) return { marker, href };
  if (last?.marker === marker && pageFor(last.href, available)) return last;
}

export function menuSelection(path: string, current: string, available: Page[], previous?: string) {
  const target = `${path}?menu=${current}`;
  // 生产共页只剩一个入口时，切换页内分栏仍沿用该入口。
  if (path === production) {
    if (current !== "tasks" && current !== "requests") return;
    return (pageFor(target, available) ?? available.find((page) => pathOf(page.url) === path))?.url;
  }
  // 调整历史没有独立的菜单入口。优先保留最近的可见组织项，重新应用方案后也要核对它仍可见。
  if (path !== "/dashboard/organization" || pageFor(target, available)) return target;
  if (previous && pathOf(previous) === path && pageFor(previous, available)) return previous;
  if (current === "history") return available.find((page) => pathOf(page.url) === path)?.url;
}

// 工作台按页面保留一个标签。临时隐藏入口时保留原固定、关闭和访问记录，恢复后仍可使用。
export function visibleWorkspace(state: WorkspaceState & { path: string }, available: Page[], selections: Selections) {
  if (available === pages) return { ...state, current: pageFor(state.path) };
  const resolve = (href: string) => {
    const target = selections[href] ?? initialEntries[href] ?? href;
    return pageFor(target, available) ?? (!selections[href] ? pageFor(href, available) : undefined);
  };
  const visible = (list: string[]) =>
    list.flatMap((href) => {
      const page = resolve(href);
      return page ? [page.url] : [];
    });
  return {
    current: resolve(state.path),
    tabs: visible(state.tabs),
    recent: visible(state.recent),
    closed: visible(state.closed),
    pinned: state.pinned.filter((href) => resolve(pathOf(href))),
    folded: state.folded,
  };
}
