import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { type Filters, type GridReport, progress, statuses } from "./grid-report";
import { csvCell, type OwnerSite, type Reading, summarizeReadings, validMetric } from "./owner-data";
import { daysInMonth } from "./report";

export type StationMonth = {
  site: OwnerSite;
  month: string;
  days: number;
  supplied: Reading;
  received: Reading;
};

// 一站一次查询整个区间。先核对自然月是否齐全，再按每个站月的原始值筛选。
export async function readGridRange(
  site: OwnerSite,
  role: Role,
  signal: AbortSignal,
  query: string,
): Promise<StationMonth[]> {
  const params = new URLSearchParams(query);
  const year = params.get("year");
  const start = Number(params.get("startMonth"));
  const end = Number(params.get("endMonth"));
  const report = await jsonRequest<GridReport | null>(role, stationPath(site.id, `reports/grid?${query}`), signal);
  if (
    report?.stationId !== site.id ||
    report.year !== year ||
    !Array.isArray(report.months) ||
    report.months.length !== end - start + 1 ||
    !report.months.every(Boolean)
  ) {
    throw new ApiError("上网年报与所选电站或月份范围不一致。", 0);
  }
  const months = new Map(report.months.map((row) => [row.month, row]));
  return Array.from({ length: end - start + 1 }, (_, i) => {
    const month = `${year}-${String(start + i).padStart(2, "0")}`;
    const days = daysInMonth(month);
    const row = months.get(month);
    const supplied = row?.metrics?.export;
    const received = row?.metrics?.import;
    if (
      !row ||
      (row.calendarDays != null && row.calendarDays !== days) ||
      !supplied ||
      !received ||
      !validMetric(supplied, days, true) ||
      !validMetric(received, days, true)
    ) {
      throw new ApiError(`${month} 上网或下网数据不完整，请核对报表。`, 0);
    }
    return stationMonth(site, row);
  });
}

export function stationMonth(site: OwnerSite, row: GridReport["months"][number]): StationMonth {
  const { export: supplied, import: received } = row.metrics;
  return {
    site,
    month: row.month,
    days: daysInMonth(row.month),
    supplied: { ...supplied, dayCount: supplied.dayCount ?? null },
    received: { ...received, dayCount: received.dayCount ?? null },
  };
}

function summarize(parts: StationMonth[]) {
  return {
    stations: new Set(parts.map((part) => part.site.id)).size,
    count: parts.length,
    days: parts.reduce((sum, part) => sum + part.days, 0),
    supplied: summarizeReadings(parts.map((part) => part.supplied)),
    received: summarizeReadings(parts.map((part) => part.received)),
  };
}

export type GridComparisonRow = ReturnType<typeof summarize> & {
  month: string;
  site?: OwnerSite;
};

export function gridComparisonRows(stations: StationMonth[][], status: Filters["status"]) {
  const matched = stations.flat().filter((part) => status === "all" || progress(part.supplied) === status);
  const groups = new Map<string, StationMonth[]>();
  for (const part of matched) {
    const group = groups.get(part.month) ?? [];
    group.push(part);
    groups.set(part.month, group);
  }
  const rows: GridComparisonRow[] = [];
  const monthly: GridComparisonRow[] = [];
  for (const [month, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    for (const part of group) rows.push({ month, site: part.site, ...summarize([part]) });
    const subtotal = { month, ...summarize(group) };
    monthly.push(subtotal);
    if (stations.length > 1) rows.push(subtotal);
  }
  // 从筛选后的站月重算，避免把月小计再次计入或跨站错配。
  const total: GridComparisonRow = { month: "", ...summarize(matched) };
  if (matched.length) rows.push(total);
  return { rows, monthly, total };
}

export function gridStatus({ supplied }: GridComparisonRow) {
  if (supplied.planKwh === null && supplied.actualKwh === null) return "无计划且缺报";
  if (supplied.planKwh === null) return "无计划";
  if (supplied.actualKwh === null) return "缺报";
  if (supplied.planKwh === 0) return "零计划";
  return statuses[progress(supplied)];
}

export function gridComparisonCsv(label: string, status: Filters["status"], rows: GridComparisonRow[]) {
  const headers = [
    "统计范围（虚构样例）",
    "完成情况筛选",
    "类型",
    "月份",
    "业主",
    "电站编号",
    "电站名称",
    "电站数",
    "站月数",
    "计划上网电量(kWh)",
    "上网电量(kWh)",
    "下网电量(kWh)",
    "上网偏差(kWh)",
    "上网完成率(%)",
    "可比站月数",
    "上网已报天数(汇总为站日)",
    "下网已报天数(汇总为站日)",
    "应报天数(汇总为站日)",
    "上网计划完成情况",
  ];
  const lines = rows.map((row) => {
    const { site, month, supplied, received } = row;
    const subtotal = month ? "月小计" : "筛选合计";
    return [
      label,
      statuses[status],
      site ? "站月明细" : subtotal,
      month,
      site?.owner ?? "",
      site?.id ?? "",
      site?.name ?? "",
      row.stations,
      row.count,
      supplied.planKwh,
      supplied.actualKwh,
      received.actualKwh,
      supplied.deviationKwh,
      supplied.completionRate?.toFixed(2) ?? null,
      supplied.comparable,
      supplied.dayCount,
      received.dayCount,
      row.days,
      site ? gridStatus(row) : "",
    ];
  });
  const csv = [headers, ...lines].map((line) => line.map(csvCell).join(",")).join("\r\n");
  return `data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${csv}\r\n`)}`;
}
