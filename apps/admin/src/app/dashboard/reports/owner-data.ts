import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Role, Station } from "@/lib/power";

import type { SiteProfile } from "../stations/profile";
import { type GridReport, gridPeriod, initialFilters } from "./grid-report";
import {
  aggregate,
  daysInMonth,
  generationValues,
  isGridAmount,
  type MonthlyReport,
  type Quantities,
  reportedSum,
} from "./report";

export type OwnerSite = Station & { owner: string };
export type Reading = Quantities & { dayCount: number | null };
export type SiteReading = OwnerSite & {
  calendarDays: number;
  generation: Reading;
  grid: Reading;
  auxiliary: number | null;
  auxiliaryDays: number | null;
};

export async function readProfile(site: Station, role: Role, signal: AbortSignal): Promise<OwnerSite> {
  const profile = await jsonRequest<SiteProfile>(role, stationPath(site.id, "sites"), signal);
  if (
    profile.stationId !== site.id ||
    profile.name !== site.name ||
    profile.capacityMW !== site.capacityMW ||
    !Number.isFinite(site.capacityMW) ||
    site.capacityMW < 0 ||
    typeof profile.owner !== "string" ||
    !profile.owner.trim()
  ) {
    throw new ApiError("站点档案与当前授权站点不一致或缺少业主。", 0);
  }
  return { ...site, owner: profile.owner };
}

function validKwh(value: number | null, grid = false) {
  return value === null || ((grid ? isGridAmount(value) : Number.isSafeInteger(value)) && value >= 0);
}

export function validMetric(metric: Reading, days: number, grid = false) {
  if (!validKwh(metric.planKwh) || !validKwh(metric.actualKwh, grid)) return false;
  // 旧版可能没有已报天数。明确返回的天数必须与读数和自然月相符。
  const count = metric.dayCount;
  if (count == null) return true;
  return Number.isInteger(count) && count <= days && (metric.actualKwh === null ? count === 0 : count > 0);
}

export async function readSiteMonth(
  site: OwnerSite,
  role: Role,
  signal: AbortSignal,
  month: string,
): Promise<SiteReading> {
  const period = gridPeriod(month, false, initialFilters);
  const [production, grid] = await Promise.all([
    jsonRequest<MonthlyReport>(role, stationPath(site.id, `reports?month=${month}`), signal),
    jsonRequest<GridReport>(role, stationPath(site.id, `reports/grid?${period.query}`), signal),
  ]);
  const row = grid.months[0];
  const calendarDays = daysInMonth(month);
  if (
    production.stationId !== site.id ||
    production.month !== month ||
    grid.stationId !== site.id ||
    grid.year !== month.slice(0, 4) ||
    grid.months.length !== 1 ||
    row?.month !== month ||
    (row.calendarDays != null && row.calendarDays !== calendarDays)
  ) {
    throw new ApiError("月报与当前站点或月份不一致。", 0);
  }

  // 上网报表同时带有发电口径。两次请求之间若发生修订，不拼接不同的月报。
  const { generation: check, export: supplied, auxiliary } = row.metrics;
  const generation = { ...generationValues(production), dayCount: production.dayCount ?? check?.dayCount ?? null };
  if (
    typeof production.hasPlan !== "boolean" ||
    typeof production.hasData !== "boolean" ||
    !check ||
    !supplied ||
    !auxiliary ||
    !validMetric(generation, calendarDays) ||
    !validMetric(supplied, calendarDays, true) ||
    !validMetric(auxiliary, calendarDays) ||
    check.planKwh !== generation.planKwh ||
    check.actualKwh !== generation.actualKwh ||
    (check.dayCount != null && check.dayCount !== generation.dayCount)
  ) {
    throw new ApiError("月报数据不完整或发电记录已变化。", 0);
  }
  return siteMonth(site, row, generation);
}

export function siteMonth(
  site: OwnerSite,
  row: GridReport["months"][number],
  generation: Reading = row.metrics.generation,
): SiteReading {
  const { export: supplied, auxiliary } = row.metrics;
  return {
    ...site,
    calendarDays: daysInMonth(row.month),
    generation,
    grid: { ...supplied, dayCount: supplied.dayCount ?? null },
    auxiliary: auxiliary.actualKwh,
    auxiliaryDays: auxiliary.dayCount ?? null,
  };
}

function reportedDays(days: (number | null)[]) {
  // 任一站天数未知时，不能把其余站点的天数当作全部已报站日。
  return days.includes(null) ? null : reportedSum(days);
}

export function summarizeReadings(readings: Reading[]) {
  return { ...aggregate(readings), dayCount: reportedDays(readings.map((reading) => reading.dayCount)) };
}

function summarize(sites: SiteReading[]) {
  return {
    count: sites.length,
    capacity: sites.reduce((sum, site) => sum + site.capacityMW, 0),
    calendarDays: sites.reduce((sum, site) => sum + site.calendarDays, 0),
    generation: summarizeReadings(sites.map((site) => site.generation)),
    grid: summarizeReadings(sites.map((site) => site.grid)),
    auxiliary: reportedSum(sites.map((site) => site.auxiliary)),
    auxiliaryDays: reportedDays(sites.map((site) => site.auxiliaryDays)),
  };
}

export type OwnerRow = ReturnType<typeof summarize> & {
  kind: "电站" | "业主小计" | "合计";
  owner: string;
  name: string;
  id: string;
};

export function comparisonRows(sites: SiteReading[]) {
  const byOwner = new Map<string, SiteReading[]>();
  for (const site of sites) {
    const group = byOwner.get(site.owner) ?? [];
    group.push(site);
    byOwner.set(site.owner, group);
  }
  const rows: OwnerRow[] = [];
  for (const [owner, group] of byOwner) {
    for (const site of group) {
      rows.push({ kind: "电站", id: site.id, name: site.name, owner, ...summarize([site]) });
    }
    rows.push({ kind: "业主小计", id: "", name: "", owner, ...summarize(group) });
  }
  // 合计只取站点原始行，按各自可比站点重新汇总，不累加小计或平均百分比。
  const total: OwnerRow = { kind: "合计", id: "", name: "", owner: "", ...summarize(sites) };
  rows.push(total);
  return { rows, total, owners: byOwner.size };
}

export function csvCell(value: string | number | null) {
  if (typeof value !== "string") return value ?? "";
  const text = /^\s*[=+@-]/.test(value) ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
}

export function comparisonCsv(month: string, rows: OwnerRow[]) {
  const headers = [
    "月份（虚构样例）",
    "类型",
    "业主",
    "电站编号",
    "电站名称",
    "电站数",
    "装机容量(MW)",
    "发电计划(kWh)",
    "实际发电量(kWh)",
    "发电完成率(%)",
    "发电可比站数",
    "上网计划(kWh)",
    "上网电量(kWh)",
    "上网完成率(%)",
    "上网可比站数",
    "综合厂用电量(kWh)",
    "发电已报天数(汇总为站日)",
    "发电应报天数(汇总为站日)",
    "上网已报天数(汇总为站日)",
    "上网应报天数(汇总为站日)",
    "厂用已报天数(汇总为站日)",
    "厂用应报天数(汇总为站日)",
  ];
  const cells = (metric: OwnerRow["generation"]) => [
    metric.planKwh,
    metric.actualKwh,
    metric.completionRate?.toFixed(2) ?? null,
    metric.comparable,
  ];
  const lines = rows.map((row) => [
    month,
    row.kind === "电站" ? "电站小计" : row.kind,
    row.owner,
    row.id,
    row.name,
    row.count,
    row.capacity,
    ...cells(row.generation),
    ...cells(row.grid),
    row.auxiliary,
    row.generation.dayCount,
    row.calendarDays,
    row.grid.dayCount,
    row.calendarDays,
    row.auxiliaryDays,
    row.calendarDays,
  ]);
  const csv = [headers, ...lines].map((line) => line.map(csvCell).join(",")).join("\r\n");
  return `data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${csv}\r\n`)}`;
}
