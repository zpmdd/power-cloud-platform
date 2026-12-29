import {
  BookOpenCheck,
  BookOpenText,
  CalendarCheck,
  CalendarRange,
  ChartColumnIncreasing,
  ChartNoAxesCombined,
  ChartPie,
  ClipboardList,
  ClipboardPenLine,
  Cpu,
  Drone,
  Factory,
  Files,
  Gauge,
  GraduationCap,
  HardHat,
  House,
  ListChecks,
  Network,
  Scale,
  ShieldCheck,
  TableProperties,
  TabletSmartphone,
  UsersRound,
  Wrench,
} from "lucide-react";

import { type BusinessView, businessEntries, businessHref, findBusiness, homeHref } from "./business";

// Each phrase starts with the visible topic followed by its aliases.
// The workspace tab manager also uses the combined keyword string.
function topics(...phrases: string[]) {
  return { keywords: phrases.join(" "), topics: phrases.map((phrase) => phrase.split(" ")) };
}

export const organizationTopics = new Map([
  ["organization/users", "用户管理 用户名称 分配角色 用户状态"],
  ["organization/roles", "角色管理 角色名称 权限字符"],
  ["organization/menus", "菜单管理 菜单树 菜单排序 权限标识 组件"],
  ["organization/departments", "部门管理 部门树 类别编码 部门类型"],
  ["organization/grants", "电站授权 站点授权 授权预览 调整历史"],
]);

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
        ...topics(
          "月度对账 月度电量对账 发电量对账 电量核对 月度核对 月报 日报对账",
          "发电量汇总 发电计划 月计划 实际发电量 计划偏差 电量差额",
          "电量导出 月报导出",
        ),
      },
      {
        id: "daily",
        title: "生产日报",
        short: "日报",
        icon: TableProperties,
        ...topics(
          "生产日报 发电日报 日发电量 每日电量 日电量 日报填报 日报录入",
          "日报修订 修改日报 修订记录 电量修订 修订历史 历史版本",
        ),
      },
      {
        id: "metering",
        title: "发电计划与计量",
        short: "计量",
        icon: Gauge,
        ...topics(
          "发电计划 年度发电计划 计划上网电量 上网计划 年度计划与实绩 计量计划",
          "生产日报详情 合并日报 多口径日报 日上网电量 下网电量 厂用电量",
          "月度电量分析统计 月度分析 限电标识 限电标志 限电损失 损失电量",
        ),
      },
      {
        id: "reports",
        title: "电量报表",
        short: "报表",
        icon: ChartColumnIncreasing,
        ...topics(
          "生产电量月度统计 月度电量统计 统计报表 发电量报表 发电月报 电量月报 月度电量分析统计",
          "生产电量年度统计 年度电量统计 逐月统计 发电年报 电量年报",
          "上网月报 上网电量月报 进度偏差 完成率",
          "上网年报 上网电量年报 逐月计划",
          "逐日核对 月度分析与逐日核对",
          "业主对照",
        ),
      },
      {
        id: "assessments",
        title: "两个细则考核",
        short: "考核",
        icon: Scale,
        ...topics(
          "两个细则管理 两个细则 奖惩 奖罚 奖励 处罚 考核单位",
          "考核明细 考核金额 奖罚金额 处理状态 待处理 考核确认 年度考核",
        ),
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
        ...topics(
          "生产计划方案 生产计划管理 生产计划模板 方案模板",
          "生产方案 生产方案管理 工作任务执行项 执行项 任务清单",
          "工作任务下达 下达生产任务 生产任务下达 生产任务下发 生产派单 工作计划 周期任务",
          "生产任务新建 新建生产任务 创建生产任务 新增生产任务",
          "执行前预审 生产预审 生产任务预审 生产申请 新建方案并送审 提请审核 提请执行前预审",
          "生产任务审核 审核生产任务 生产审核 批量审核",
          "结果审核 生产任务结果审核 生产任务执行后审核",
          "生产任务执行 执行生产任务 生产填报",
          "生产任务维护 维护生产任务 维护查询 生产任务调整",
        ),
      },
      {
        id: "standards",
        title: "巡检标准",
        short: "标准",
        icon: ListChecks,
        ...topics(
          "巡检标准 标准库 巡视标准 标准版本 巡视项目 巡检项目 检查方法 填报类型",
          "巡检方案配置 方案启停 关联标准 标准引用 版本对比",
        ),
      },
      {
        id: "plans",
        title: "巡检方案",
        short: "方案",
        icon: BookOpenCheck,
        ...topics(
          "巡检方案 方案详情 执行数 执行周期 项目预览",
          "巡检任务新建 新建巡检任务 创建巡检任务 巡检派单 巡检任务下达 巡检任务下发 下达巡检任务 生成巡检任务 生成任务",
        ),
      },
      {
        id: "tasks",
        title: "巡检任务",
        short: "巡检",
        icon: ClipboardList,
        ...topics(
          "巡检任务执行 现场巡检 计划日期 巡检填报 逐项填报 巡检结果",
          "巡检任务审核 审核巡检任务 巡检审核 审核意见 退回 归档",
          "巡检任务维护 巡检任务详情 巡检记录 执行记录 历史",
        ),
      },
      {
        id: "inspections",
        title: "巡检统计",
        short: "统计",
        icon: ChartPie,
        ...topics(
          "巡检统计与追溯 巡检报表 历史回溯 退回记录 归档率 执行率",
          "任务执行情况统计 任务执行统计 生产任务统计 巡检任务统计 执行报表 未审核",
        ),
      },
    ],
  },
  {
    id: "assets",
    label: "电站与设备",
    items: [
      {
        id: "stations",
        title: "站点档案",
        short: "站点",
        icon: Factory,
        ...topics(
          "电站管理 站点管理 电站档案 站点信息 电站容量 核定容量 业主 项目部 站点授权范围 导出",
          "电站大屏 首页 电站总览 站点总览 运营概况 可视化大屏",
        ),
      },
      {
        id: "assets",
        title: "设备运维中心",
        short: "运维",
        icon: Network,
        ...topics(
          "设备运维中心 站内区域 区域树 电站概览树 基础数据 设备运维与缺陷知识",
          "设备清单",
          "设备台账详情 间隔编码 设备参数 部件台账 设备部件",
          "设备型号 设备型号详情 型号参数 厂家",
          "设备模型分类 电站模型管理 模型分类绑定 模型树",
          "设备位置标注 地理位置 经纬度 设备坐标 设备定位 站内示意图 设备地图 标注状态",
          "设备台账统计 设备统计 分类数量",
        ),
      },
      {
        id: "devices",
        title: "设备台账",
        short: "设备",
        icon: Cpu,
        ...topics(
          "设备台账 设备台帐 设备明细 设备详情 设备台账详情 设备编号 型号 运行状态",
          "导入台账 设备台账导入 台账导入 设备导入",
          "设备登记资料 设备登记维护",
          "设备附件 附件下载 设备资料",
          "航巡演练 机巢 无人机 航巡任务 低电告警 回执记录 航巡计划 设备次序 周期计划 到点回执",
          "影像判读 航巡影像 可见光 红外复检 复核建单",
          "航巡报告 影像归档 判读统计 复检趋势 航巡报告下载",
        ),
      },
      {
        id: "records",
        title: "站内记录",
        short: "记录",
        icon: CalendarRange,
        ...topics(
          "年度生产任务 年度生产记录",
          "年度巡检任务 年度巡检记录",
          "缺陷记录 站内缺陷记录",
          "采集与共享 数据采集 数据共享 数据监控 订阅 本地投递 收件箱 拒收告警 延迟告警 投递监控",
        ),
      },
      {
        id: "terminals",
        title: "PAD终端",
        short: "终端",
        icon: TabletSmartphone,
        ...topics(
          "PAD终端 终端台账 终端管理 移动终端 平板终端 终端编号 任务类型 启用 停用 状态",
          "终端绑定 绑定历史 换绑 解绑",
        ),
      },
    ],
  },
  {
    id: "quality",
    label: "缺陷管理",
    items: [
      {
        id: "defects",
        title: "缺陷与消缺",
        short: "消缺",
        icon: Wrench,
        ...topics(
          "缺陷故障管理 故障管理 缺陷工单 设备报缺 缺陷登记 故障等级 停机 待消缺 消缺处理",
          "消缺审核 审核消缺 缺陷审核 审核类型 缺陷描述",
          "缺陷类别管理 缺陷故障类别 类别维护 消缺时限",
          "缺陷统计 消缺统计 按设备类型 按缺陷类别",
        ),
      },
      {
        id: "knowledge",
        title: "缺陷知识库",
        short: "知识",
        icon: BookOpenText,
        ...topics(
          "缺陷知识中心 知识中心 故障知识 共享案例 故障描述 消缺耗时 设备运维与缺陷知识",
          "缺陷故障类别 故障分类 故障类别 消缺时限",
          "查看案例 故障类别案例",
          "缺陷共享管理 共享管理 批量共享 撤销共享",
        ),
      },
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
        ...topics(
          "安全生产检查 安全检查 检查单位 检查内容",
          "隐患排查治理 安全隐患排查 隐患整改 隐患治理 责任人 发现时间",
          "安全管理周报 安全周报 跨月周",
          "安全管理月报 安全月报",
        ),
      },
      {
        id: "equipment",
        title: "事件与工器具",
        short: "事件",
        icon: HardHat,
        ...topics(
          "不安全事件 安全事件 事件登记 事件类型 发生时间 完成时间",
          "安全工器具管理 安全工器具 工器具台账 工器具导入 检验周期 校验日期",
        ),
      },
      {
        id: "tickets",
        title: "两票档案",
        short: "两票",
        icon: Files,
        ...topics(
          "两票管理 两票执行 两票记录 工作票 操作票 票据档案 附件 PDF预览",
          "两票流程演练 填票送审 模拟签发 模拟许可 演练归档",
        ),
      },
      {
        id: "checklists",
        title: "月度检查",
        short: "月检",
        icon: CalendarCheck,
        ...topics(
          "其他检查项维护 检查项管理 检查类别 检查项目",
          "月度检查填报 月检填报 月度检查表 检查月报 填报状态 历史月份",
        ),
      },
      {
        id: "training",
        title: "培训与持证",
        short: "培训",
        icon: GraduationCap,
        ...topics(
          "培训工作填报 培训记录 月度培训 培训详情 培训资料 培训PDF",
          "安全持证管理 证件台账 证书管理 证件类别 复审日期",
          "持证情况统计 持证统计 证件统计 证件类型",
        ),
      },
    ],
  },
  {
    id: "system",
    label: "系统管理",
    items: [
      {
        id: "organization",
        title: "组织与授权",
        short: "授权",
        icon: UsersRound,
        ...topics(...organizationTopics.values()),
      },
    ],
  },
];

export const defaultGroups = sidebarItems.map((group) => ({
  ...group,
  items: group.items.map((item) => ({ ...item, url: `/dashboard/${item.id}`, group: group.label })),
}));
export const pages = defaultGroups.flatMap((group) => group.items);
export type Page = (typeof pages)[number] & { alternateOf?: string; formerTitle?: string; formerGroup?: string };
export type PageGroup = { id: string; label: string; items: Page[]; alternates?: Page[] };

const homeTitle = businessEntries[0].title;
export const homeGroup: PageGroup = {
  id: "work-home",
  label: homeTitle,
  items: [
    { id: "work-home", url: homeHref, title: homeTitle, short: homeTitle, group: homeTitle, icon: House, ...topics() },
  ],
};

const shortNames: Partial<Record<BusinessView, string>> = {
  operations: "运维",
  knowledge: "知识",
  models: "型号",
  devices: "台账",
  classifications: "分类",
  positions: "位置",
  grants: "授权",
  terminals: "终端",
  daily: "日报",
  assessments: "细则",
  "production-plans": "计划",
  "production-items": "方案",
  standards: "标准",
  dispatch: "下达",
  "production-create": "新建",
  "inspection-create": "巡建",
  "production-review": "审核",
  "inspection-review": "巡审",
  "production-execute": "执行",
  "production-maintain": "维护",
  "inspection-maintain": "巡维",
  "defect-categories": "类别",
  "shared-cases": "共享",
  "generation-month": "月度",
  "generation-year": "年度",
  execution: "执行",
  "monthly-analysis": "分析",
  "safety-week": "周报",
  "safety-month": "月报",
  "safety-checks": "检查",
  incidents: "事件",
  tools: "器具",
  "check-items": "项目",
  "monthly-checks": "月检",
  certificates: "持证",
};

// 只有主入口参加目录排序。共用模块的旧地址和周期视图仍各自保留权限、页签与检索词。
type Direct = "records" | "energy" | "tasks" | "inspections" | "aerial";
type Item = [key: BusinessView | Direct, title: string, moduleLabel?: string, period?: BusinessView];
const directories: { id: string; label: string; items: Item[] }[] = [
  {
    id: "work-operations",
    label: "运维中心",
    items: [
      ["operations", "设备运维", "设备清单与部件"],
      ["knowledge", "缺陷知识库", "故障类别与案例"],
      ["records", "站内记录"],
      ["exchange", "采集与共享"],
    ],
  },
  {
    id: "work-production-models",
    label: "电站模型管理",
    items: [
      ["stations", "电站管理", "站点档案"],
      ["classifications", "设备模型分类"],
      ["models", "设备型号"],
      ["devices", "设备台账", "设备登记资料"],
      ["positions", "设备位置标注"],
      ["terminals", "PAD 终端", "终端台账"],
    ],
  },
  {
    id: "work-production-power",
    label: "电量管理",
    items: [
      ["generation-plan", "发电计划与计量", "月度计量"],
      ["daily", "生产日报", "发电日报"],
      ["energy", "月度对账"],
      ["assessments", "两个细则考核", "本站考核明细"],
    ],
  },
  {
    id: "work-production-plans",
    label: "生产任务管理",
    items: [
      ["production-plans", "生产计划方案", "生产任务总览"],
      ["production-items", "方案任务清单"],
      ["production-create", "生产任务新建"],
      ["dispatch", "工作任务下达"],
      ["production-review", "生产任务审核"],
      ["production-execute", "生产任务执行"],
      ["production-maintain", "生产任务维护"],
    ],
  },
  {
    id: "work-production-tasks",
    label: "巡检管理",
    items: [
      ["standards", "巡检标准", "标准库与方案"],
      ["inspection-plans", "巡检方案", "本站巡检方案"],
      ["inspection-create", "巡检任务新建"],
      ["tasks", "巡检任务执行"],
      ["inspection-review", "巡检任务审核"],
      ["inspection-maintain", "巡检任务维护"],
      ["aerial", "无人机管理（预留）"],
    ],
  },
  {
    id: "work-production-defects",
    label: "缺陷管理",
    items: [
      ["defects", "缺陷登记与消缺", "缺陷工单与统计"],
      ["resolution-review", "消缺审核"],
      ["defect-categories", "缺陷故障类别"],
      ["shared-cases", "缺陷共享管理"],
    ],
  },
  {
    id: "work-production-safety",
    label: "安全管理",
    items: [
      ["safety-checks", "安全生产检查", "检查与隐患"],
      ["hazards", "隐患排查治理"],
      ["incidents", "不安全事件", "事件与工器具"],
      ["tickets", "两票管理", "两票档案"],
      ["tools", "安全工器具管理"],
      ["monthly-checks", "月度检查填报", "月度检查表"],
      ["check-items", "其他检查项维护"],
      ["training", "培训工作填报", "培训与持证"],
      ["certificates", "安全持证管理"],
    ],
  },
  {
    id: "work-production-reports",
    label: "统计报表",
    items: [
      ["generation-month", "发电量统计", "电量综合报表", "generation-year"],
      ["grid-statistics", "上网电量统计"],
      ["monthly-analysis", "月度电量分析"],
      ["owner-comparison", "业主电量对照"],
      ["asset-statistics", "设备台账统计"],
      ["execution", "任务执行统计"],
      ["inspections", "巡检统计与追溯"],
      ["defect-statistics", "缺陷统计"],
      ["safety-week", "安全管理报表", undefined, "safety-month"],
      ["certificate-statistics", "持证情况统计"],
    ],
  },
  {
    id: "work-system",
    label: "系统功能",
    items: [
      ["users", "用户管理", "组织与授权"],
      ["departments", "部门管理"],
      ["roles", "角色管理"],
      ["menus", "菜单管理"],
      ["grants", "电站授权"],
    ],
  },
];

function rename(page: Page, group: string, title: string, alternateOf?: string): Page {
  const aliases = [page.title, page.group].filter((name) => name !== title && name !== group);
  if (alternateOf) aliases.push(`${page.title}（扩展）`);
  return {
    ...page,
    title,
    group,
    alternateOf,
    formerTitle: page.title,
    formerGroup: page.group,
    keywords: [page.keywords, ...aliases].join(" "),
    topics: [...aliases.map((name) => [name]), ...page.topics],
  };
}

export function dashboardGroups(base: PageGroup[], custom = false): PageGroup[] {
  if (custom) return [homeGroup, ...base];
  const modules = new Map(base.flatMap(({ items }) => items.map((page) => [page.id, page] as const)));
  if (modules.has("devices")) {
    modules.set("aerial", {
      id: "aerial",
      url: "/dashboard/aerial",
      title: "无人机管理",
      short: "预留",
      group: "扩展功能",
      icon: Drone,
      ...topics("无人机"),
    });
  }
  const work = new Map<string, { page: Page; source: Page }>();
  for (const { key, title, section, group } of businessEntries) {
    const source = modules.get(section);
    if (!source) continue;
    work.set(key, {
      source,
      page: {
        id: `work-${key}`,
        url: businessHref(key),
        title,
        short: shortNames[key] ?? title.slice(0, 2),
        group: group || "生产管理",
        icon: source.icon,
        ...topics(),
      },
    });
  }
  const groups = [homeGroup];
  for (const { id, label, items } of directories) {
    const visible: Page[] = [];
    const alternates: Page[] = [];
    for (const [key, title, moduleLabel, period] of items) {
      const entry = work.get(key);
      const page = entry?.page ?? modules.get(key);
      if (!page) continue;
      visible.push(rename(page, label, title));
      if (moduleLabel && entry) alternates.push(rename(entry.source, label, moduleLabel, page.id));
      const variant = period && work.get(period)?.page;
      if (variant) alternates.push({ ...variant, alternateOf: page.id });
    }
    if (visible.length) groups.push({ id, label, items: visible, alternates });
  }
  return groups;
}

export function availablePages(groups: PageGroup[]) {
  return groups.flatMap(({ items, alternates = [] }) => [...items, ...alternates]);
}

export const workspaceDefaults = dashboardGroups(defaultGroups);
export const workspacePages = availablePages(workspaceDefaults);

const groupNames = new Map([
  ["生产计划任务", "计划"],
  ["生产计划管理", "计划"],
  ["生产方案管理", "方案"],
  ["电站模型管理", "模型"],
]);
export const shortGroupLabel = (label: string) => groupNames.get(label) ?? label.slice(0, 2);

export const pathOf = (href: string) => href.split("?")[0];
export function pageFor(href: string, available = workspacePages) {
  const url = available === workspacePages || available === pages ? pathOf(href) : href;
  return available.find((page) => page.url === url);
}

// 工作台入口按业务键匹配，独立模块按实际地址匹配，不沿用侧栏合并后的父项。
export function pageHeadingTitle(title: string, view?: BusinessView, path?: string, available = workspacePages) {
  const href = view ? businessHref(view) : path;
  const page = href && pageFor(href, available);
  if (!page || (!view && (!page.alternateOf || page.id.startsWith("work-")))) return title;

  // 同一页面还会渲染独立的方案、演练、权限面板和多站对比，保留这些对象的标题。
  const section = view ? findBusiness(view)?.section : page.id;
  if (section === "assets" && title === "多站设备统计") return title;
  if (section === "standards" || section === "tickets" || section === "devices" || section === "organization") {
    if (title !== pages.find(({ id }) => id === section)?.title) return title;
  }
  return page.title;
}

type SearchLink = { page: Page; topic: string };

// 仅完整输入命中，避免“核”改变原有顺序，或把“发电量 报表”误标成直达页签。
const exactAliases = new Map([
  ["核对", { id: "energy", topic: "月度对账" }],
  ["发电量报表", { id: "reports", topic: "发电量报表" }],
]);

const normalize = (text: string) => text.normalize("NFKC").trim().toLowerCase();
function catalogFor(available: Page[]) {
  return available.map((page) => ({
    page,
    context: [page.title, page.group, page.id, page.formerTitle ?? "", page.formerGroup ?? ""].map(normalize),
    groups: [page.group, page.formerGroup ?? ""].flatMap((name) => [normalize(name), normalize(shortGroupLabel(name))]),
    entries: [[page.title, page.short, page.id], ...page.topics, [page.group]].map((terms) => ({
      topic: terms[0],
      words: terms.map(normalize),
    })),
  }));
}
const catalog = catalogFor(workspacePages);

function relevance(words: string[], query: string, parts: string[]) {
  if (words[0] === query) return 0;
  if (words.includes(query)) return 1;
  if (words.some((word) => word.startsWith(query))) return 2;
  if (words.some((word) => word.includes(query))) return 3;
  if (parts.length && parts.every((part) => words.some((word) => word.includes(part)))) return 4;
  return Infinity;
}

export function searchGroups(
  input: string,
  recent: string[],
  available: Page[] = pages,
): { title: string; links: SearchLink[] }[] {
  const parts = normalize(input).split(/\s+/);
  const query = parts.join("");
  const merged = available.some((page) => page.alternateOf);
  const seen = new Set<string>();
  function first({ page }: SearchLink) {
    if (!merged) return true;
    const key = page.alternateOf ?? page.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }
  if (!query) {
    const visited = recent
      .flatMap((href) => {
        const page = pageFor(href, available);
        return page ? [{ page, topic: page.title }] : [];
      })
      .filter(first)
      .slice(0, 3);
    const all = available.filter(
      (page) =>
        !page.alternateOf && (!merged || !visited.some((link) => (link.page.alternateOf ?? link.page.id) === page.id)),
    );
    return [
      { title: "最近访问", links: visited },
      { title: "全部功能", links: all.map((page) => ({ page, topic: page.title })) },
    ].filter((group) => group.links.length);
  }

  // 完整名称优先于其他模块的同名主题。旧名与当前名称相同时，先到主入口。
  if (merged) {
    const exact = available.filter((page) =>
      [page.title, page.formerTitle].some((name) => name && normalize(name).replace(/\s/g, "") === query),
    );
    if (exact.length)
      return [{ title: "搜索结果", links: exact.map((page) => ({ page, topic: page.title })).filter(first) }];
  }
  const matches: (SearchLink & { rank: number })[] = [];
  const alias = parts.length === 1 ? exactAliases.get(query) : undefined;
  for (const { page, context, entries, groups } of available === workspacePages ? catalog : catalogFor(available)) {
    // 只把组名与入口名的两词组合当作精确命中，单独输入短名仍按原主题匹配。
    if (
      parts.length === 2 &&
      parts.some((part, index) => groups.includes(part) && entries[0].words.includes(parts[1 - index]))
    ) {
      matches.push({ page, topic: page.title, rank: 0 });
      continue;
    }
    const terms = parts.length > 1 ? parts.filter((part) => !context.includes(part)) : [];
    // 紧凑组名也能限定主题，如「计划 结果审核」。保留仅剩的关键词。
    if (terms.length === 2) {
      const group = terms.findIndex((term) => groups.includes(term));
      if (group >= 0) terms.splice(group, 1);
    }
    let rank = Infinity;
    let topic = "";
    const candidates = alias?.id === page.id ? [...entries, { topic: alias.topic, words: [query] }] : entries;
    for (const entry of candidates) {
      const score = relevance(entry.words, query, terms);
      if (score < rank) {
        rank = score;
        topic = entry.topic;
      }
    }
    if (topic) matches.push({ page, topic, rank });
  }
  if (!matches.length) return [];
  return [{ title: "搜索结果", links: matches.sort((a, b) => a.rank - b.rank).filter(first) }];
}

export type WorkspaceState = {
  tabs: string[];
  pinned: string[];
  recent: string[];
  closed: string[];
  folded: string[];
};

export const initialWorkspace: WorkspaceState = {
  tabs: [homeHref],
  pinned: [homeHref],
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
  return typeof value === "string" && workspacePages.some((page) => page.url === value);
}

export function readWorkspace(key: string): WorkspaceState {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved) return initialWorkspace;
    const list = (value: unknown) => (Array.isArray(value) ? value.filter(validPage) : []);
    const tabs = distinctTabs([homeHref, ...list(saved.tabs)]);
    const pinned = distinctTabs([homeHref, ...list(saved.pinned)]).filter((path) => tabs.includes(path));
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
