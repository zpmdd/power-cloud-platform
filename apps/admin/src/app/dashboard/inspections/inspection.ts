import type { Task, TaskStatus } from "@/lib/power";

export type Inspection = Omit<Task, "history"> & {
  assignedAt: string;
  updatedAt: string;
  submitCount: number;
  returnCount: number;
};

export type Summary = {
  total: number;
  byStatus: Record<TaskStatus, number>;
  executedCount: number;
  returnedTaskCount: number;
  returnCount: number;
  executionRate: number | null;
  archiveRate: number | null;
};

type Result = { stationId: string; summary: Summary };
export type InspectionList = Result & { items: Inspection[] };
export type Report = Result & {
  byPlan: (Summary & { planId: string; planName: string })[];
  byMonth: (Summary & { month: string })[];
};

export const statuses = ["assigned", "submitted", "returned", "archived"] as const;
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
};

export function defaultFilters(month: string): Filters {
  return { planId: "all", status: "all", period: "all", year: month.slice(0, 4), month, startDate: "", endDate: "" };
}

// 仅发送当前选用的派单时间条件，允许日期范围只有一端。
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
  return params.size ? `?${params.toString()}` : "";
}
