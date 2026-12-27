import { ApiError, isSnapshot, jsonRequest } from "@/lib/api";
import type { Role } from "@/lib/power";

import { kinds, type Summary } from "../metering/metering";
import type { GridReport, gridPeriod } from "./grid-report";
import { type OwnerSite, summarizeReadings, validMetric } from "./owner-data";
import { daysInMonth, reportedSum, validComparison } from "./report";

export type Period = Pick<ReturnType<typeof gridPeriod>, "year" | "start" | "end"> & { statistics?: boolean };
export type ProductionStats = {
  approvedMW: number | null;
  connectedMW: number | null;
  zeroDays: Record<string, number | null>;
  external: Record<string, { kwh: number | null; days: number }>;
  province: string | null;
  projectId: string;
  project: string;
};
export type ComparisonStation = Omit<OwnerSite, "id"> & {
  stationId: string;
  grid: GridReport;
  statistics?: ProductionStats;
};
type ComparisonReport = {
  year: string;
  startMonth: number;
  endMonth: number;
  stations: ComparisonStation[];
  snapshot: string;
};

export type ComparisonSource = { path: string; report: ComparisonReport };

const analysisFields = ["limitedDays", "curtailedKwh", "faultLossKwh"] as const;

function validSummary(row: Partial<Summary> | null, days: number) {
  if (row?.calendarDays !== days || !row.analysis) return false;
  for (const field of analysisFields) {
    const value = row.analysis[field];
    if (value !== null && (!Number.isSafeInteger(value) || value < 0)) return false;
  }
  return kinds.every((kind) => {
    const metric = row.metrics?.[kind];
    const grid = kind === "export" || kind === "import";
    return (
      metric && Number.isInteger(metric.dayCount) && validMetric(metric, days, grid) && validComparison(metric, grid)
    );
  });
}

function matchesGrid(grid: GridReport | null, site: OwnerSite, { year, start, end }: Period) {
  if (
    grid?.stationId !== site.id ||
    grid.year !== year ||
    !isSnapshot(grid.snapshot) ||
    !Array.isArray(grid.months) ||
    grid.months.length !== end - start + 1
  )
    return false;

  let elapsed = 0;
  for (const [index, row] of grid.months.entries()) {
    const month = `${year}-${String(start + index).padStart(2, "0")}`;
    const days = daysInMonth(month);
    if (!validSummary(row, days) || row.month !== month) return false;
    if (row.exportPlanVersion !== null && (!Number.isSafeInteger(row.exportPlanVersion) || row.exportPlanVersion < 1))
      return false;
    elapsed += days;
  }
  if (!validSummary(grid.total, elapsed)) return false;
  for (const field of analysisFields) {
    if (grid.total.analysis[field] !== reportedSum(grid.months.map((row) => row.analysis[field]))) return false;
  }
  return kinds.every((kind) => {
    const total = grid.total.metrics[kind];
    const sum = summarizeReadings(grid.months.map((row) => row.metrics[kind]));
    return (
      total.planKwh === sum.planKwh &&
      total.actualKwh === sum.actualKwh &&
      total.dayCount === sum.dayCount &&
      total.deviationKwh === sum.deviationKwh &&
      total.completionRate === sum.completionRate
    );
  });
}

function matchesStatistics({ statistics: stats, grid }: ComparisonStation) {
  if (
    !stats?.zeroDays ||
    !stats.external ||
    typeof stats.projectId !== "string" ||
    !stats.projectId.trim() ||
    typeof stats.project !== "string" ||
    !stats.project.trim() ||
    (stats.province !== null && typeof stats.province !== "string")
  )
    return false;
  if (![stats.approvedMW, stats.connectedMW].every((v) => v === null || (Number.isFinite(v) && v >= 0))) return false;
  return grid.months.every(({ month, metrics, calendarDays, analysis }) => {
    const loss = stats.external[month];
    if (
      !loss ||
      !validMetric({ actualKwh: loss.kwh, dayCount: loss.days, planKwh: null }, calendarDays) ||
      !Number.isInteger(loss.days)
    )
      return false;
    for (const [value, days] of [
      [analysis.curtailedKwh, analysis.curtailedDays],
      [analysis.faultLossKwh, analysis.faultLossDays],
    ] as const) {
      if (
        days === undefined ||
        !validMetric({ actualKwh: value, dayCount: days, planKwh: null }, calendarDays) ||
        !Number.isInteger(days)
      )
        return false;
    }
    const count = stats.zeroDays[month];
    return metrics.generation.dayCount === 0
      ? count === null
      : count !== null && Number.isInteger(count) && count >= 0 && count <= metrics.generation.dayCount;
  });
}

export async function readComparison(role: Role, sites: OwnerSite[], period: Period, signal: AbortSignal) {
  const query = new URLSearchParams();
  for (const site of sites) query.append("station", site.id);
  query.set("year", period.year);
  query.set("startMonth", String(period.start));
  query.set("endMonth", String(period.end));
  if (period.statistics) query.set("statistics", "1");
  const path = `/reports/comparison?${query}`;
  let report: ComparisonReport | null;
  try {
    report = await jsonRequest<ComparisonReport | null>(role, path, signal);
  } catch (error) {
    // 只有旧服务缺少整个路由时才逐站读取，权限和数据错误不得降级。
    if (error instanceof ApiError && error.status === 404 && error.message === "路径不存在") return null;
    throw error;
  }
  if (
    !isSnapshot(report?.snapshot) ||
    report.year !== period.year ||
    report.startMonth !== period.start ||
    report.endMonth !== period.end ||
    !Array.isArray(report.stations) ||
    report.stations.length !== sites.length
  )
    throw new ApiError("对照报表的版本、月份范围或站点数量不符，请刷新后核对。", 0);

  for (const [index, site] of sites.entries()) {
    const row = report.stations[index];
    if (
      row?.stationId !== site.id ||
      row.name !== site.name ||
      row.capacityMW !== site.capacityMW ||
      row.owner !== site.owner ||
      !matchesGrid(row.grid, site, period) ||
      (period.statistics && !matchesStatistics(row))
    )
      throw new ApiError(`${site.name} 的档案或区间报表不完整，请刷新后核对。`, 0);
  }
  return { path, report };
}

// 核对整个响应，包括筛选后未显示的月份与各站版本。对象字段先后不影响结果，站点与月份顺序必须一致。
function content(value: ComparisonReport) {
  return JSON.stringify(value, (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
}

export async function verifyComparison(role: Role, { path, report }: ComparisonSource, signal: AbortSignal) {
  const latest = await jsonRequest<ComparisonReport | null>(role, `${path}&snapshot=${report.snapshot}`, signal);
  if (latest?.snapshot !== report.snapshot || content(latest) !== content(report)) {
    throw new ApiError("对照报表已变化或复查内容不完整，请刷新后重新核对。", 409);
  }
}
