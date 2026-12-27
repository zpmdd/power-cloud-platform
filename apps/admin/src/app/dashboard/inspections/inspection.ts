import type { InspectionReading, TaskStatus } from "@/lib/power";

import { localTimeText } from "../defects/elapsed";
import { samePeriod } from "../tasks/_components/plan-period";
import { hasWithdrawal } from "../tasks/_components/task-history";

export type Inspection = Omit<InspectionReading, "history"> & {
  assignedAt: string;
  updatedAt: string;
  submitCount: number;
  returnCount: number;
};

export type Summary = {
  total: number;
  issuedCount?: number;
  effectiveCount?: number;
  withdrawnCount?: number;
  byStatus: Record<TaskStatus, number>;
  executedCount: number;
  returnedTaskCount: number;
  returnCount: number;
  executionRate: number | null;
  archiveRate: number | null;
};

type Result = { stationId: string; summary: Summary; workPlans?: string[]; historicalPlanIds?: string[] };
export type InspectionList = Result & { items: Inspection[]; withdrawnItems?: Inspection[] };
export function matchesRetention(item: Inspection, record: InspectionReading & Inspection) {
  return (
    record.withdrawn === true &&
    record.id === item.id &&
    record.stationId === item.stationId &&
    record.version === item.version &&
    record.assignedAt === item.assignedAt &&
    record.updatedAt === item.updatedAt &&
    record.planId === item.planId &&
    record.planVersion === item.planVersion &&
    samePeriod(item, record)
  );
}

export type Report = Result & {
  byPlan: (Summary & { planId: string; planName: string })[];
  byMonth: (Summary & { month: string })[];
};

export const statuses = ["assigned", "submitted", "returned", "archived"] as const;

export function inspectionTime(at: string) {
  // 无偏移的首派沿用原日，不经过浏览器本地时区换算。
  return localTimeText(at) ?? localTimeText(`${at}+08:00`) ?? "";
}

export type DispatchTotals = Pick<Summary, "total" | "issuedCount" | "effectiveCount" | "withdrawnCount">;

export function inspectionScope(row: DispatchTotals) {
  return row.issuedCount === undefined
    ? `有效 ${row.total} 单 · 累计与撤派未分列`
    : `累计派发 ${row.issuedCount} 单 · 有效 ${row.total} 单 · 已核撤派 ${row.withdrawnCount} 单`;
}

export function validCounts(row: DispatchTotals) {
  const { total, issuedCount, effectiveCount, withdrawnCount } = row;
  if (!Number.isSafeInteger(total) || total < 0) return false;
  if (issuedCount === undefined && effectiveCount === undefined && withdrawnCount === undefined) return true;
  return (
    effectiveCount === total &&
    Number.isSafeInteger(issuedCount) &&
    withdrawnCount !== undefined &&
    Number.isSafeInteger(withdrawnCount) &&
    withdrawnCount >= 0 &&
    issuedCount === total + withdrawnCount
  );
}

export function matchingCounts(summary: DispatchTotals, rows: DispatchTotals[]) {
  return (
    validCounts(summary) &&
    rows.every(validCounts) &&
    rows.reduce((sum, row) => sum + row.total, 0) === summary.total &&
    rows.reduce((sum, row) => sum + (row.withdrawnCount ?? 0), 0) === (summary.withdrawnCount ?? 0)
  );
}

export function validInspectionList(data: InspectionList, station: string, year?: string) {
  const { items, withdrawnItems = [], summary } = data;
  if (
    data.stationId !== station ||
    !summary ||
    !summary.byStatus ||
    !validCounts(summary) ||
    !Array.isArray(items) ||
    items.length !== summary.total ||
    !Array.isArray(withdrawnItems) ||
    withdrawnItems.length !== (summary.withdrawnCount ?? 0)
  )
    return false;
  const ids = new Set<string>();
  function matches(item: Inspection) {
    const at = inspectionTime(item?.assignedAt);
    if (!at || (year && !at.startsWith(`${year}-`)) || item.stationId !== station || !item.id || ids.has(item.id))
      return false;
    ids.add(item.id);
    return true;
  }
  return (
    items.every((item) => matches(item) && !hasWithdrawal(item) && statuses.includes(item.status)) &&
    statuses.every((status) => summary.byStatus[status] === items.filter((row) => row.status === status).length) &&
    summary.executedCount === items.filter((row) => row.submitCount > 0).length &&
    withdrawnItems.every(
      (item) =>
        matches(item) &&
        item.withdrawn === true &&
        item.readOnly === true &&
        !item.withdrawalUnverified &&
        item.status === "assigned" &&
        item.version > 1 &&
        item.submitCount === 0 &&
        item.returnCount === 0,
    )
  );
}
export const statusColor = {
  assigned: "bg-(--series-primary)",
  submitted: "bg-amber-500",
  returned: "bg-red-500",
  archived: "bg-(--series-secondary)",
} satisfies Record<TaskStatus, string>;

export type Filters = {
  planId: string;
  status: TaskStatus | "all";
  period: "all" | "year" | "month" | "range";
  year: string;
  month: string;
  startDate: string;
  endDate: string;
  plannedYear: string;
  plannedStartDate: string;
  plannedEndDate: string;
  workPlan: string;
};

export function defaultFilters(month: string): Filters {
  return {
    planId: "all",
    status: "all",
    period: "all",
    year: month.slice(0, 4),
    month,
    startDate: "",
    endDate: "",
    plannedYear: "",
    plannedStartDate: "",
    plannedEndDate: "",
    workPlan: "",
  };
}

// 计划年度按开始日归属，计划日期按期间相交，与派单时间条件取交集。
export function inspectionQuery(filters: Filters) {
  const { planId, status, period, year, month, startDate, endDate } = filters;
  const params = new URLSearchParams();
  if (planId !== "all") params.set("planId", planId);
  if (status !== "all") params.set("status", status);
  if (period === "year") params.set("year", year);
  if (period === "month") params.set("month", month);
  if (period === "range") {
    if (startDate) params.set("startDate", startDate);
    if (endDate) params.set("endDate", endDate);
  }
  if (filters.plannedYear) params.set("plannedYear", filters.plannedYear);
  if (filters.plannedStartDate) params.set("plannedStartDate", filters.plannedStartDate);
  if (filters.plannedEndDate) params.set("plannedEndDate", filters.plannedEndDate);
  if (filters.workPlan.trim()) params.set("workPlan", filters.workPlan.trim());
  return params.size ? `?${params.toString()}` : "";
}
