import { stationPath } from "@/lib/api";
import { statusNames, type Task, type TaskStatus } from "@/lib/power";

import { type Defect, type Detail as DefectDetail, statuses as defectStatuses, detailPath } from "../defects/defects";
import type { Inspection, InspectionList } from "../inspections/inspection";
import { type ProductionTask, taskPath } from "../production/production";

export const sections = {
  production: { label: "年度生产任务", date: "计划开始日", href: "/dashboard/production", link: "生产任务" },
  inspections: { label: "年度巡检任务", date: "派单日", href: "/dashboard/tasks", link: "巡检任务" },
  defects: { label: "缺陷记录", date: "报缺日", href: "/dashboard/defects", link: "缺陷与消缺" },
};
export type Section = keyof typeof sections;
export const names = { ...statusNames, ...defectStatuses };
export type Status = TaskStatus | Defect["status"];
export type Source = ProductionTask[] | InspectionList | Defect[];

// 原有生产单没有方案版本，新版详情还会记录每次调期前后的日期。
type Schedule = Pick<ProductionTask, "startDate" | "endDate">;
type Reschedule = Pick<ProductionTask["history"][number], "role" | "at" | "note"> & {
  action: "reschedule";
  before: Schedule;
  after: Schedule;
};
type ProductionDetail = Omit<ProductionTask, "history"> & {
  planVersion?: number | null;
  history: (ProductionTask["history"][number] | Reschedule)[];
};
export type RecordDetail = ProductionDetail | (Task & Inspection) | DefectDetail;
export type Row = Pick<Inspection, "id" | "version" | "title" | "result"> & {
  day: string;
  endDate?: string;
  inspectionPlan?: ReturnType<typeof savedInspectionPlan>;
  status: Status;
};

// 仅使用派单时保存的内容，旧单缺项不从当前方案或派单日补齐。
export function savedInspectionPlan(item: Inspection) {
  const text = (value?: string) => (typeof value === "string" && value.trim() ? value : "未记录");
  return { plannedDate: text(item.plannedDate), workPlan: text(item.workPlan), cycle: text(item.cycle) };
}

export function recordPath(station: string, section: Section, id: string) {
  if (section === "defects") return detailPath(station, id);
  const key = encodeURIComponent(id);
  if (section === "production") return `${taskPath(station)}/${key}`;
  return stationPath(station, `inspections/${key}/history`);
}

function kind(item: ProductionDetail | Inspection | Defect): Section {
  if ("reportedAt" in item) return "defects";
  return "startDate" in item ? "production" : "inspections";
}

export function matches(detail: RecordDetail, station: string, section: Section, id: string) {
  return detail.stationId === station && detail.id === id && kind(detail) === section;
}

// 生产任务按计划开始日，巡检与缺陷按服务端保存的东八区业务日期归属。
export function annualRows(data: Source, station: string, section: Section, year: string): Row[] | undefined {
  if (!Array.isArray(data) && (data.stationId !== station || section !== "inspections")) return;
  const rows: Row[] = [];
  for (const item of Array.isArray(data) ? data : data.items) {
    if (item.stationId !== station || kind(item) !== section) return;
    const { id, status, version, result } = item;
    const fields = { id, status, version, result };
    if ("reportedAt" in item) {
      rows.push({ ...fields, day: item.reportedAt.slice(0, 10), title: `${item.deviceName} · ${item.description}` });
    } else if ("startDate" in item) {
      rows.push({ ...fields, day: item.startDate, endDate: item.endDate, title: item.title });
    } else {
      rows.push({
        ...fields,
        day: item.assignedAt.slice(0, 10),
        title: item.title,
        inspectionPlan: savedInspectionPlan(item),
      });
    }
  }
  return rows.filter((item) => item.day.startsWith(`${year}-`)).sort((a, b) => b.day.localeCompare(a.day));
}

export function summarize(items: Row[], month: number, status: string, query: string) {
  const id = query.trim().replace(/^#/, "").toLowerCase();
  const counts = Array<number>(12).fill(0);
  const byStatus: Partial<Record<Status, number>> = {};
  const selected: Row[] = [];
  let archived = 0;
  let inMonth = 0;
  for (const item of items) {
    const index = Number(item.day.slice(5, 7));
    counts[index - 1]++;
    if (item.status === "archived") archived++;
    if (month && month !== index) continue;
    if (!item.id.toLowerCase().includes(id)) continue;
    inMonth++;
    byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
    if (status === "all" || status === item.status) selected.push(item);
  }
  return { counts, archived, inMonth, byStatus, selected };
}
