import type { Defect } from "../defects/defects";
import {
  hoursText,
  instant,
  localTimeText,
  recordedRecoverySeconds,
  recoveryIntervalSeconds,
  runningPeriod,
  secondsSinceDiscovery,
} from "../defects/elapsed";
import type { KnowledgeCase } from "./case-info";
import type { Category } from "./case-search";
import { matchesCase } from "./case-source";

export type WorkRow = KnowledgeCase | Defect;
export const emptyQuery = {
  deviceType: "",
  category: "",
  keyword: "",
  status: "",
  discoveredFrom: "",
  discoveredTo: "",
  shared: "",
};
export type Query = typeof emptyQuery;

// 通用词只用于检索。实际类别沿用本站目录编号，不写入目录或生成案例。
const types = [
  "线路",
  "主变",
  "SVG",
  "二次设备",
  "箱变",
  "逆变器",
  "直流汇流箱",
  "组件",
  "接地/站用变",
  "风机",
  "高压开关柜",
  "互感器",
  "断路器/隔离开关",
  "避雷器",
  "隔离开关",
  "GIS",
  "交流汇流箱",
  "变流器",
  "变压器",
  "箱逆变一体机",
  "储能系统",
  "低压配电",
  "环境监测仪",
  "电抗器/电容器",
  "光伏跟踪系统",
  "杆塔",
  "其他",
];
const secondary = ["保护装置故障", "测控装置故障", "自动装置故障", "通信远动装置故障", "其他"];

export function deviceTypes(categories: Category[], rows: WorkRow[]) {
  const options = new Set(types);
  for (const row of [...categories, ...rows]) if (row.deviceType) options.add(row.deviceType);
  return Array.from(options, (id) => ({ id, name: id }));
}

function categoryKey(id: string | null | undefined, name: string) {
  return id ? `id:${id}` : `name:${name}`;
}

export function childrenOf(type: string, categories: Category[], rows: WorkRow[]) {
  const children = new Map<string, string>();
  const names = new Set<string>();
  const duplicates = new Set<string>();
  function add(id: string | undefined | null, name: string, enabled = true) {
    const key = categoryKey(id, name);
    if (!name || children.has(key)) return;
    if (names.has(name)) duplicates.add(name);
    names.add(name);
    children.set(key, name + (enabled ? "" : "（停用）"));
  }
  for (const item of categories) if (item.deviceType === type) add(item.id, item.name, item.enabled);
  for (const row of rows) if (row.deviceType === type) add(row.categoryId, row.categoryName);
  if (type === "二次设备") for (const name of secondary) if (!names.has(name)) add(null, name);
  return Array.from(children, ([id, name]) => ({
    id,
    name: duplicates.has(name.replace(/（停用）$/, ""))
      ? `${name} · ${id.startsWith("id:") ? id.slice(3) : "历史名称"}`
      : name,
  }));
}

export function workRows(stationId: string, manage: boolean, cases: KnowledgeCase[], orders: Defect[]) {
  const rows: WorkRow[] = cases.filter((row) => matchesCase(row, stationId, row.id, manage));
  if (!manage) return rows;
  const ids = new Set(rows.map((item) => item.id));
  for (const order of orders) {
    if (order.stationId === stationId && order.status !== "archived" && !ids.has(order.id)) {
      rows.push(order);
      ids.add(order.id);
    }
  }
  const time = (row: WorkRow) => instant(row.discoveredAt) ?? instant(row.reportedAt) ?? 0;
  return rows.sort((a, b) => time(b) - time(a));
}

export function workStatus(row: WorkRow) {
  if ("status" in row) return row.status;
  return row.source === "example" ? "example" : "archived";
}

export function matchesQuery(row: WorkRow, query: Query) {
  if (query.deviceType && row.deviceType !== query.deviceType) return false;
  if (query.category && categoryKey(row.categoryId, row.categoryName) !== query.category) return false;
  if (query.status && workStatus(row) !== query.status) return false;
  if (query.shared && (!("source" in row) || String(row.shared) !== query.shared)) return false;
  if (query.discoveredFrom || query.discoveredTo) {
    const date = localTimeText(row.discoveredAt)?.slice(0, 10);
    if (!date || date < query.discoveredFrom || (query.discoveredTo && date > query.discoveredTo)) return false;
  }
  const keyword = query.keyword.trim().toLowerCase();
  return (
    !keyword ||
    [row.deviceName, row.deviceType, row.categoryName, row.location, row.description, row.result].some((field) =>
      field?.toLowerCase().includes(keyword),
    )
  );
}

// 默认只返回实录。共享管理另行展示本机估算，原调用方仍可传入参考时刻单取估算值。
export function faultHours(row: WorkRow, now?: number) {
  if ("source" in row) return hoursText(recoveryIntervalSeconds(row));
  if (now !== undefined) {
    const period = runningPeriod(row);
    const running = period && secondsSinceDiscovery(period, now);
    if (running !== null) return `约 ${hoursText(running)}`;
  }
  return hoursText(recordedRecoverySeconds(row));
}
