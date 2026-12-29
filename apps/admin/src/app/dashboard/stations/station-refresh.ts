import type { Role } from "@/lib/power";

import { defaultFilters, type Filters, fieldValue, type SiteProfile, tableFields } from "./profile";

type TableScope = { role: Role; stationId: string };
export type TableQuery = { filters: Filters; open: boolean; more: boolean };

// 重读站点会卸载清单。工作台每次访问都会新建 recent 数组，仅借用其引用，不向访问记录写入条件。
const pending = new WeakMap<string[], TableScope & { query: TableQuery }>();

export function rememberTableQuery(visit: string[], { role, stationId }: TableScope, query: TableQuery) {
  pending.set(visit, { role, stationId, query });
}

export function initialTableQuery(visit: string[], { role, stationId }: TableScope): TableQuery {
  const saved = pending.get(visit);
  return saved?.role === role && saved.stationId === stationId
    ? saved.query
    : { filters: defaultFilters, open: true, more: false };
}

// 组件挂载完成再清除，保持初始化读取无副作用。
export function finishTableRefresh(visit: string[]) {
  pending.delete(visit);
}

// 摘要只回显已由本次授权档案核实的候选，收起条件也不能泄露过期选项。
export function tableSummary({ filters, open, more }: TableQuery, profiles: SiteProfile[], loading: boolean) {
  const main: string[] = [];
  const extra: string[] = [];
  if (filters.owner) {
    main.push(profiles.some((profile) => profile.owner === filters.owner) ? filters.owner : "业主需重选");
  }
  if (filters.stationId) {
    const site = profiles.find(
      (profile) => profile.stationId === filters.stationId && (!filters.owner || profile.owner === filters.owner),
    );
    main.push(site ? `${site.name} · ${site.stationId}` : "电站名称需重选");
  }
  if (filters.keyword.trim()) main.push(filters.keyword.trim());
  for (const { key, label } of tableFields) {
    const value = filters[key];
    if (value === "all") continue;
    if (!profiles.some((profile) => fieldValue(profile, key) === value)) extra.push(`${label}需重选`);
    else extra.push(value === "未提供" ? `${label}未提供` : value);
  }
  const count = main.length + extra.length;
  if (!count) return "";
  const hidden = open ? extra : main.concat(extra);
  const show = !loading && (!open || !more) && hidden.length > 0;
  return `已筛选 ${count} 项${show ? ` · ${hidden.join(" / ")}` : ""}`;
}
