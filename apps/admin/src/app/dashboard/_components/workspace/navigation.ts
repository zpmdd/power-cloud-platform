import { BookOpenCheck, ChartNoAxesCombined, ClipboardList, Cpu, Factory, TableProperties } from "lucide-react";

export const sidebarItems = [
  {
    id: "production",
    label: "生产管理",
    items: [
      {
        id: "energy",
        title: "月度对账",
        short: "对账",
        icon: ChartNoAxesCombined,
        keywords: "发电计划 月报 电量 导出",
      },
      { id: "daily", title: "生产日报", short: "日报", icon: TableProperties, keywords: "修订 版本 历史 电量 填报" },
    ],
  },
  {
    id: "inspection",
    label: "巡检管理",
    items: [
      { id: "plans", title: "巡检方案", short: "方案", icon: BookOpenCheck, keywords: "创建 派单 生成" },
      { id: "tasks", title: "巡检任务", short: "任务", icon: ClipboardList, keywords: "填报 审核 退回 归档 历史" },
    ],
  },
  {
    id: "assets",
    label: "资产管理",
    items: [
      { id: "stations", title: "站点档案", short: "站点", icon: Factory, keywords: "电站 授权 容量 导出" },
      { id: "devices", title: "设备台账", short: "设备", icon: Cpu, keywords: "附件 下载 型号 状态" },
    ],
  },
];

export const pages = sidebarItems.flatMap((group) =>
  group.items.map((item) => ({ ...item, url: `/dashboard/${item.id}`, group: group.label })),
);

export const pathOf = (href: string) => href.split("?")[0];
export const pageFor = (href: string) => pages.find((page) => page.url === pathOf(href));

export type WorkspaceState = {
  tabs: string[];
  pinned: string[];
  recent: string[];
  closed: string[];
  folded: string[];
};

export const initialWorkspace: WorkspaceState = {
  tabs: [],
  pinned: [],
  recent: [],
  closed: [],
  folded: [],
};

// A workspace has one tab per page. Keep the latest complete URL, including the filters.
export function distinctTabs(hrefs: string[]) {
  const seen = new Set<string>();
  return hrefs.filter((href) => {
    const path = pathOf(href);
    if (seen.has(path)) return false;
    seen.add(path);
    return true;
  });
}

export function tabGroups({ tabs, pinned, recent }: WorkspaceState, path: string) {
  const current = tabs.filter((href) => pathOf(href) === path);
  const fixed = tabs.filter((href) => pathOf(href) !== path && pinned.includes(pathOf(href)));
  const rest = tabs.filter((href) => !current.includes(href) && !fixed.includes(href));
  const last = recent.filter((href) => rest.includes(href)).slice(0, 5);
  return [
    { label: "当前", items: current },
    { label: "固定", items: fixed },
    { label: "最近访问", items: last },
    { label: "其他标签", items: rest.filter((href) => !last.includes(href)) },
  ];
}

function validPage(value: unknown): value is string {
  return typeof value === "string" && pages.some((page) => page.url === value);
}

export function readWorkspace(key: string): WorkspaceState {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved) return initialWorkspace;
    const list = (value: unknown) => (Array.isArray(value) ? value.filter(validPage) : []);
    const tabs = distinctTabs(list(saved.tabs));
    const pinned = list(saved.pinned).filter((path) => tabs.some((href) => pathOf(href) === path));
    return {
      tabs,
      pinned,

      recent: distinctTabs(list(saved.recent)).slice(0, 10),
      closed: distinctTabs(list(saved.closed)).filter((item) => !tabs.some((tab) => pathOf(tab) === pathOf(item))),
      folded: Array.isArray(saved.folded)
        ? saved.folded.filter((id: unknown) => typeof id === "string")
        : initialWorkspace.folded,
    };
  } catch {
    return initialWorkspace;
  }
}

export function visit(state: WorkspaceState, href: string): WorkspaceState {
  if (!validPage(href)) return state;
  const same = (item: string) => pathOf(item) === pathOf(href);
  return {
    ...state,
    tabs: state.tabs.some(same) ? state.tabs.map((tab) => (same(tab) ? href : tab)) : [...state.tabs, href],
    recent: [href, ...state.recent.filter((item) => !same(item))].slice(0, 10),
    closed: state.closed.filter((item) => !same(item)),
  };
}
