import {
  BookOpenCheck,
  CalendarRange,
  ChartColumnIncreasing,
  ChartNoAxesCombined,
  ChartPie,
  ClipboardList,
  ClipboardPenLine,
  Cpu,
  Factory,
  Network,
  ShieldCheck,
  TableProperties,
  Wrench,
} from "lucide-react";

export const sidebarItems = [
  {
    id: "power",
    label: "电量管理",
    items: [
      {
        id: "energy",
        title: "月度对账",
        short: "对账",
        icon: ChartNoAxesCombined,
        keywords: "发电计划 月报 电量 导出",
      },
      { id: "daily", title: "生产日报", short: "日报", icon: TableProperties, keywords: "修订 版本 历史 电量 填报" },
      {
        id: "reports",
        title: "电量报表",
        short: "报表",
        icon: ChartColumnIncreasing,
        keywords: "生产电量月度统计 生产电量年度统计 月度电量分析统计 偏差",
      },
    ],
  },
  {
    id: "inspection",
    label: "生产与巡检",
    items: [
      {
        id: "production",
        title: "生产任务",
        short: "生产",
        icon: ClipboardPenLine,
        keywords: "生产计划方案 生产方案 工作任务下达 生产任务新建 生产任务审核 生产任务执行 生产任务维护",
      },
      {
        id: "plans",
        title: "巡检方案",
        short: "方案",
        icon: BookOpenCheck,
        keywords: "创建 下达 派单 生成 巡检任务新建",
      },
      {
        id: "tasks",
        title: "巡检任务",
        short: "巡检",
        icon: ClipboardList,
        keywords: "填报 巡检任务审核 巡检任务维护 退回 归档 历史",
      },
      {
        id: "inspections",
        title: "巡检统计",
        short: "统计",
        icon: ChartPie,
        keywords: "巡检统计与追溯 任务执行情况统计 退回 历史",
      },
    ],
  },
  {
    id: "assets",
    label: "电站与设备",
    items: [
      { id: "stations", title: "站点档案", short: "站点", icon: Factory, keywords: "电站管理 电站 授权 容量 导出" },
      {
        id: "assets",
        title: "设备运维中心",
        short: "运维",
        icon: Network,
        keywords: "设备型号 设备模型分类 设备位置标注 设备台账统计 区域树 地理位置 基础数据",
      },
      { id: "devices", title: "设备台账", short: "设备", icon: Cpu, keywords: "设备台账详情 台账 明细 附件 下载 型号" },
      {
        id: "records",
        title: "站内记录",
        short: "记录",
        icon: CalendarRange,
        keywords: "年度生产任务 年度巡检任务 缺陷记录",
      },
    ],
  },
  {
    id: "quality",
    label: "缺陷管理",
    items: [
      { id: "defects", title: "缺陷与消缺", short: "消缺", icon: Wrench, keywords: "缺陷故障管理 消缺审核 缺陷统计" },
    ],
  },
  {
    id: "safety",
    label: "安全管理",
    items: [
      {
        id: "safety",
        title: "检查与隐患",
        short: "隐患",
        icon: ShieldCheck,
        keywords: "安全生产检查 隐患排查治理 安全管理周报 安全管理月报",
      },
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
