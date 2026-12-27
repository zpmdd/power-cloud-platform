import { ApiError, isSnapshot, jsonRequest, stationPath } from "@/lib/api";
import { monthLabel, type Role, type Station } from "@/lib/power";

import { csvCell } from "../reports/owner-data";
import { belongsToSite, type SiteProfile } from "../stations/profile";
import { matchingCounts, type Summary, statuses } from "./inspection";

export const names = { production: "生产任务", inspection: "巡检任务" };
export const taskTypes = { all: "全部任务", ...names };

export type Totals = Summary & { inProgressCount: number };
export type Group = {
  taskType: keyof typeof names;
  dateField: "startDate" | "assignedAt";
  summary: Totals;
  byMonth: (Totals & { month: string })[];
};
export type Criteria = { taskType: keyof typeof taskTypes; year: string; startMonth: string; endMonth: string };
export type Execution = {
  stationId: string;
  year: string;
  startMonth: number;
  endMonth: number;
  taskType: keyof typeof taskTypes;
  snapshot: string;
  groups: Group[];
};

export function matchesQuery(data: Execution, stationId: string, selection: Criteria) {
  const types = selection.taskType === "all" ? Object.keys(names) : [selection.taskType];
  return (
    data.stationId === stationId &&
    data.year === selection.year &&
    data.startMonth === Number(selection.startMonth) &&
    data.endMonth === Number(selection.endMonth) &&
    data.taskType === selection.taskType &&
    isSnapshot(data.snapshot) &&
    Array.isArray(data.groups) &&
    data.groups.length === types.length &&
    types.every((type) => {
      const group = data.groups.find((row) => row.taskType === type);
      return (
        group?.dateField === (type === "production" ? "startDate" : "assignedAt") &&
        Array.isArray(group.byMonth) &&
        (type !== "inspection" ||
          (matchingCounts(group.summary, group.byMonth) &&
            validTotals(group.summary) &&
            group.byMonth.every(validTotals))) &&
        group.byMonth.length === data.endMonth - data.startMonth + 1 &&
        group.byMonth.every((row, i) => row.month === `${data.year}-${String(data.startMonth + i).padStart(2, "0")}`)
      );
    })
  );
}

export type WorkSite = Station & {
  owner: string;
  productionDepartment: string | null;
  project: string;
  projectId?: string;
};

export type WorkReport = Execution & {
  organization: Pick<WorkSite, "productionDepartment" | "owner" | "project"> & {
    projectId: string;
    excludedProductionCount: number;
  };
};

export async function readWorkSite(site: Station, role: Role, signal: AbortSignal): Promise<WorkSite> {
  const profile = await jsonRequest<SiteProfile>(role, stationPath(site.id, "sites"), signal);
  const { owner, project, projectId, productionDepartment } = profile;
  if (
    !belongsToSite(site, profile) ||
    typeof owner !== "string" ||
    !owner.trim() ||
    typeof project !== "string" ||
    !project.trim() ||
    (productionDepartment != null && (typeof productionDepartment !== "string" || !productionDepartment.trim()))
  ) {
    throw new ApiError("站点档案与授权站点不符或项目部信息不完整。", 409);
  }
  return { ...site, owner, project, projectId, productionDepartment: productionDepartment ?? null };
}

function count(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function validTotals(row: Totals) {
  const { assigned, submitted, archived, returned } = row.byStatus;
  return (
    [assigned, submitted, archived, returned, row.total, row.executedCount, row.returnCount].every(count) &&
    row.inProgressCount === assigned + returned &&
    row.total === row.inProgressCount + submitted + archived &&
    row.executedCount <= row.total &&
    row.executedCount >= submitted + archived + returned
  );
}

export async function readWorkReport(
  site: WorkSite,
  role: Role,
  signal: AbortSignal,
  criteria: Criteria,
  snapshot?: string,
) {
  const query = new URLSearchParams({ ...criteria, organization: "1" });
  if (snapshot) query.set("snapshot", snapshot);
  const data = await jsonRequest<WorkReport>(role, stationPath(site.id, `inspections/execution?${query}`), signal);
  const org = data.organization;
  if (
    !matchesQuery(data, site.id, criteria) ||
    (snapshot && data.snapshot !== snapshot) ||
    typeof org?.projectId !== "string" ||
    !org.projectId.trim() ||
    (site.projectId && org.projectId !== site.projectId) ||
    org.project !== site.project ||
    org.owner !== site.owner ||
    org.productionDepartment !== site.productionDepartment ||
    !count(org.excludedProductionCount) ||
    !data.groups.every(
      (g) =>
        validTotals(g.summary) &&
        g.byMonth.every(validTotals) &&
        statuses.every(
          (status) => g.byMonth.reduce((sum, row) => sum + row.byStatus[status], 0) === g.summary.byStatus[status],
        ),
    )
  ) {
    throw new ApiError("任务统计与所选电站、组织或月份不符，请重新统计。", 409);
  }
  return data;
}

export const headings = ["总任务", "已完成", "未审核", "执行中"];
type Month = {
  withdrawnCount?: number;
  month: string;
  total: number;
  archived: number;
  submitted: number;
  inProgressCount: number;
};
export type OrganizationRow = {
  key: string;
  productionDepartment: string | null;
  project: string;
  taskType: Group["taskType"];
  months: Month[];
};

export function organizationRows(reports: Pick<WorkReport, "organization" | "groups">[]) {
  const rows = new Map<string, OrganizationRow>();
  for (const { organization, groups } of reports) {
    const { productionDepartment, projectId, project } = organization;
    for (const { taskType, byMonth, summary } of groups) {
      const split = taskType === "inspection" && summary.issuedCount !== undefined;
      // 同名项目不可合并，生产部未登记的站点也不能并入已登记的部门。
      const key = JSON.stringify([productionDepartment, projectId, project, taskType]);
      let row = rows.get(key);
      if (!row) {
        const months = byMonth.map(({ month }) => ({
          month,
          total: 0,
          archived: 0,
          submitted: 0,
          inProgressCount: 0,
          withdrawnCount: split ? 0 : undefined,
        }));
        row = { key, productionDepartment, project, taskType, months };
        rows.set(key, row);
      }
      for (const [i, item] of byMonth.entries()) {
        const month = row.months[i];
        // 同一份有分列的报表里，未命中撤派的月份省略三列。跨站合并缺少分列依据时只列有效数。
        if (!split) month.withdrawnCount = undefined;
        else if (month.withdrawnCount !== undefined) month.withdrawnCount += item.withdrawnCount ?? 0;
        month.total += item.total;
        month.archived += item.byStatus.archived;
        month.submitted += item.byStatus.submitted;
        month.inProgressCount += item.inProgressCount;
      }
    }
  }
  return [...rows.values()];
}

export function gridHeadings(rows: OrganizationRow[]) {
  return rows.some((row) => row.months.some((m) => m.withdrawnCount !== undefined))
    ? [...headings, "巡检累计派发", "巡检有效单", "巡检已撤派"]
    : headings;
}

export function monthCells(row: Month, columns = headings) {
  const cells = row.total ? [row.total, row.archived, row.submitted, row.inProgressCount] : [null, null, null, null];
  if (columns.length === headings.length) return cells;
  return row.withdrawnCount === undefined
    ? [...cells, null, null, null]
    : [...cells, row.total + row.withdrawnCount, row.total, row.withdrawnCount];
}

export function executionCsv(rows: OrganizationRow[], showType: boolean) {
  const labels = ["生产部", "项目部", ...(showType ? ["任务类型"] : [])];
  const months = rows[0].months;
  const columns = gridHeadings(rows);
  const lines = [
    [...labels, ...months.flatMap((m) => columns.map((_, i) => (i === 0 ? monthLabel(m.month) : "")))],
    [...labels.map(() => ""), ...months.flatMap(() => columns)],
    ...rows.map((row) => [
      row.productionDepartment ?? "未登记",
      row.project,
      ...(showType ? [names[row.taskType]] : []),
      ...row.months.flatMap((m) => monthCells(m, columns)),
    ]),
  ];
  return `\uFEFF${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
