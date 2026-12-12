import { statusNames, type TaskStatus } from "@/lib/power";

import { eventStatuses } from "../../equipment/records";
import { statuses, types } from "../../tickets/archive-filters";
import { type Hazard, hazardLabels, type Inspection, inspectionLabels, type Report } from "./safety";

export const measures = {
  inspectionCount: { title: "安全生产检查", date: "实际检查日", unit: "次" },
  hazardCount: { title: "发现隐患", date: "发现日", unit: "项" },
  submissionCount: { title: "提交整改", date: "提交日", unit: "次" },
  returnCount: { title: "复查退回", date: "退回日", unit: "次" },
  closedCount: { title: "复查销号", date: "销号日", unit: "项" },
  openAtStart: { title: "期初未销号", date: "发现日", unit: "项" },
  openAtEnd: { title: "期末未销号", date: "发现日", unit: "项" },
  events: { title: "不安全事件", date: "发生日", unit: "起" },
  work: { title: "工作票档案", date: "归档日", unit: "份" },
  operation: { title: "操作票档案", date: "归档日", unit: "份" },
  patrols: { title: "巡检派发", date: "首次派发日", unit: "项" },
};

type Item = { id: string; title: string; date: string };
export type TicketType = keyof typeof types;
type TicketFields = {
  type: TicketType;
  project?: string | null;
  status?: string | null;
  completedAt?: string | null;
};
export type TicketRow = Item & TicketFields & { kind: "tickets" };
export type TicketArchive = Omit<Item, "date"> & TicketFields & { stationId: string; archivedOn: string };
export type Overview = {
  stationId: string;
  from: string;
  to: string;
  events: (Item & { status: keyof typeof eventStatuses })[];
  tickets: (Item & TicketFields)[];
  inspections: (Item & { status: TaskStatus })[];
};

export type SafetyItem = Item & { project: string; version: number } & (
    | { kind: "inspections"; status: Inspection["status"] }
    | { kind: "hazards"; status: Hazard["status"] }
  );

export type StationItem = (Item & { kind: "events" | "patrols"; label: string }) | TicketRow;
export type Metric = keyof typeof measures;
export type SafetyMetric = keyof Report & Metric;
export type Breakdown =
  | { metric: SafetyMetric; count: number }
  | { metric: Exclude<Metric, SafetyMetric>; rows: StationItem[] };

export function statusText(row: StationItem | SafetyItem) {
  if (row.kind === "tickets") return ticketStatus(row);
  if ("label" in row) return row.label;
  return row.kind === "inspections" ? inspectionLabels[row.status] : hazardLabels[row.status];
}

export function ticketState({ status }: TicketFields) {
  if (status === undefined || status === null || (typeof status === "string" && !status.trim())) return "missing";
  if (status === "archived" || status === "voided") return status;
  return "unknown";
}

export function ticketStatus(row: TicketFields) {
  const state = ticketState(row);
  if (state === "missing") return "未提供";
  if (state === "unknown") return "未知状态（无法核实）";
  return statuses[state];
}

export function unverifiedTicket(row: TicketFields) {
  return ticketState(row) === "unknown" || (row.status === "voided" && Boolean(row.completedAt));
}

export function missingTicketFields(row: TicketFields) {
  return row.project === undefined || row.completedAt === undefined || ticketState(row) === "missing";
}

export function ticketProject(row: TicketFields) {
  if (row.project === undefined) return "未提供";
  return row.project?.trim() ? row.project : "未记录";
}

export function completionTime(row: TicketFields) {
  if (row.completedAt === undefined) return "未提供";
  if (row.status === "voided" && row.completedAt) return "无法核实";
  return row.completedAt ? row.completedAt.replace("T", " ").replace(/\+08:00$/, "") : "未记录";
}

export function searchFields(row: StationItem | SafetyItem) {
  const fields = [row.title, row.id, row.date, statusText(row)];
  if (row.kind === "tickets") fields.push(types[row.type], ticketProject(row), completionTime(row));
  else if ("project" in row) fields.push(row.project ? row.project : "未填项目部");
  return fields;
}

// The station overview uses "inspections" for patrol dispatches, separate from safety checks.
export function stationRows(overview: Overview) {
  const rows: Record<Exclude<Metric, SafetyMetric>, StationItem[]> = {
    events: overview.events.map((row) => ({ ...row, kind: "events", label: eventStatuses[row.status] ?? row.status })),
    work: [],
    operation: [],
    patrols: overview.inspections.map((row) => ({
      ...row,
      kind: "patrols",
      label: statusNames[row.status] ?? row.status,
    })),
  };
  for (const row of overview.tickets) {
    rows[row.type].push({ ...row, kind: "tickets" });
  }
  return rows;
}
