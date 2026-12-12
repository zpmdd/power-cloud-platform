import { statusNames, type TaskStatus } from "@/lib/power";

import { eventStatuses } from "../../equipment/records";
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
export type Overview = {
  stationId: string;
  from: string;
  to: string;
  events: (Item & { status: keyof typeof eventStatuses })[];
  tickets: (Item & { type: "work" | "operation" })[];
  inspections: (Item & { status: TaskStatus })[];
};

export type SafetyItem = Item & { project: string; version: number } & (
    | { kind: "inspections"; status: Inspection["status"] }
    | { kind: "hazards"; status: Hazard["status"] }
  );

export type StationItem = Item & { kind: "events" | "tickets" | "patrols"; label: string };
export type Metric = keyof typeof measures;
export type SafetyMetric = keyof Report & Metric;
export type Breakdown =
  | { metric: SafetyMetric; count: number }
  | { metric: Exclude<Metric, SafetyMetric>; rows: StationItem[] };

export function statusText(row: StationItem | SafetyItem) {
  if ("label" in row) return row.label;
  return row.kind === "inspections" ? inspectionLabels[row.status] : hazardLabels[row.status];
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
    rows[row.type].push({ ...row, kind: "tickets", label: row.type === "work" ? "工作票" : "操作票" });
  }
  return rows;
}
