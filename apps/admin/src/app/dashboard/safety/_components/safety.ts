import { jsonRequest, stationPath } from "@/lib/api";
import { type Role, timestamp } from "@/lib/power";

export type Kind = "inspections" | "hazards";
export type Action = "execute" | "submit" | "return" | "archive";
export const planFields = ["project", "unit", "inspector", "plannedDate", "content"] as const;
export const assignmentFields = ["owner", "dueDate"] as const;
export type Snapshot = Partial<Record<(typeof planFields)[number] | (typeof assignmentFields)[number], string>>;
export type CheckReport = { problemCount?: number; rectifiedCount?: number };
type FixReport = { completedAt?: string };
type HistoryEntry = CheckReport &
  FixReport & {
    action: "plan" | "register" | "revise" | "reassign" | "cancel" | Action;
    role: Role;
    note: string;
    at: string;
    version?: number;
    previousVersion?: number;
    confirmed?: boolean;
    linkedHazardCount?: number;
    before?: Snapshot;
    after?: Snapshot;
  };

type Entry = {
  id: string;
  stationId: string;
  project: string;
  version: number;
  archivedAt: string | null;
  history: HistoryEntry[];
};

export type Inspection = Entry &
  CheckReport & {
    status: "planned" | "executed" | "archived";
    cancelled?: boolean;
    readOnly?: boolean;
    supportsCancellation?: boolean;
    cancellationCandidate?: boolean;
    linkedHazardCount?: number | null;
    unit: string;
    inspector?: string;
    content: string;
    plannedDate: string;
    checkedDate: string | null;
    result: string;
  };

export type Hazard = Entry &
  FixReport & {
    status: "registered" | "submitted" | "returned" | "archived";
    inspectionId: string | null;
    location: string;
    description: string;
    owner: string;
    foundDate: string;
    dueDate: string;
    rectification: string;
  };

export type SafetyRecord = Inspection | Hazard;

export const inspectionLabels = { planned: "待检查", executed: "已检查", archived: "已归档" };
export const hazardLabels = { registered: "待整改", returned: "已退回", submitted: "待复查", archived: "已销号" };

export function isInspection(record: SafetyRecord): record is Inspection {
  return "plannedDate" in record;
}

export function kindOf(record: SafetyRecord): Kind {
  return isInspection(record) ? "inspections" : "hazards";
}

// 已撤销的计划仍保留原状态 planned，不再参加有效检查或办理。
export function cancelledInspection(record: SafetyRecord) {
  return (
    isInspection(record) &&
    (record.cancelled === true || (Array.isArray(record.history) && record.history.at(-1)?.action === "cancel"))
  );
}

export function retainedInspection(record: SafetyRecord) {
  return cancelledInspection(record) || (isInspection(record) && record.readOnly === true);
}

export function labelOf(record: SafetyRecord) {
  if (!isInspection(record)) return hazardLabels[record.status];
  if (cancelledInspection(record)) return "已撤销";
  if (record.readOnly) return "只读";
  return inspectionLabels[record.status];
}

export function canRevise(role: Role, record: SafetyRecord) {
  return (
    role === "operator" && !retainedInspection(record) && ["planned", "registered", "returned"].includes(record.status)
  );
}

export function revisionTitle(record: SafetyRecord) {
  return isInspection(record) ? "修改检查计划" : "调整责任人和期限";
}

export function actionsFor(role: Role, record: SafetyRecord): Action[] {
  if (retainedInspection(record)) return [];
  if (role === "operator") {
    if (record.status === "planned") return ["execute"];
    if (record.status === "registered" || record.status === "returned") return ["submit"];
  }
  if (role === "reviewer") {
    if (record.status === "executed") return ["archive"];
    if (record.status === "submitted") return ["return", "archive"];
  }
  return [];
}

export function today() {
  return timestamp(new Date().toISOString()).slice(0, 10);
}

export function safetyPath(stationId: string, resource: string) {
  return stationPath(stationId, `safety/${resource}`);
}

export function postRecord(
  role: Role,
  stationId: string,
  resource: string,
  signal: AbortSignal,
  body: Record<string, string | number>,
) {
  return jsonRequest<SafetyRecord>(role, safetyPath(stationId, resource), signal, { method: "POST", body });
}

export type Report = {
  stationId: string;
  periodType: "month" | "week";
  period: string;
  startDate: string;
  endDate: string;
  inspectionCount: number;
  hazardCount: number;
  submissionCount: number;
  returnCount: number;
  closedCount: number;
  openAtStart: number;
  openAtEnd: number;
};

// A week belongs to the ISO year of its Thursday, including at a year boundary.
export function weeksInMonth(month: string) {
  const day = 86400000;
  const [year, index] = month.split("-").map(Number);
  const first = Date.UTC(year, index - 1, 1);
  const start = first - ((new Date(first).getUTCDay() + 6) % 7) * day;
  const weeks = [];
  for (let monday = start; monday < Date.UTC(year, index, 1); monday += day * 7) {
    const isoYear = new Date(monday + 3 * day).getUTCFullYear();
    const number = Math.floor((monday + 3 * day - Date.UTC(isoYear, 0, 1)) / (7 * day)) + 1;
    if (isoYear < 1000 || monday + 6 * day >= Date.UTC(10000, 0, 1)) continue;
    weeks.push({
      value: `${isoYear}-W${String(number).padStart(2, "0")}`,
      start: new Date(monday).toISOString().slice(0, 10),
      end: new Date(monday + 6 * day).toISOString().slice(0, 10),
    });
  }
  return weeks;
}

export function reportWeek(month: string, preferred = "") {
  const weeks = weeksInMonth(month);
  return (
    weeks.find((item) => item.value === preferred) ??
    weeks.find((item) => item.start.startsWith(month)) ??
    weeks[0]
  ).value;
}

export function weeksInYear(year: string) {
  if (!/^[1-9]\d{3}$/.test(year)) return [];
  // 按周四所属年去重。跨月的同一周只出现一次。
  const weeks = new Map<string, ReturnType<typeof weeksInMonth>[number]>();
  for (let month = 1; month <= 12; month++) {
    for (const week of weeksInMonth(`${year}-${String(month).padStart(2, "0")}`)) {
      if (week.value.startsWith(year)) weeks.set(week.value, week);
    }
  }
  return [...weeks.values()];
}

export function reportQuery(month: string, week: string, project: string) {
  const params = new URLSearchParams(week ? { week } : { month });
  if (project) params.set("project", project);
  return params.toString();
}

export type RecordKey = { kind: Kind; id: string };
export type DialogState =
  | { type: "import" }
  | { type: "cancelPlan"; row: Inspection }
  | { type: "inspectionArchive" }
  | { type: "create"; kind: Kind; inspectionId?: string }
  | ({ type: "detail"; edit?: boolean; archive?: boolean } & RecordKey);

export type DialogProps = {
  close: () => void;
  refresh: () => void;
  saved: (record: SafetyRecord, message: string) => void;
};

export function createBody(kind: Kind, form: FormData, inspectionId?: string): Record<string, string> {
  const value = (key: string) => String(form.get(key) ?? "").trim();
  if (kind === "inspections") {
    const inspector = value("inspector");
    return {
      project: value("project"),
      unit: value("unit"),
      ...(inspector && { inspector }),
      content: value("content"),
      plannedDate: value("plannedDate"),
    };
  }
  const source: Record<string, string> = inspectionId
    ? { inspectionId }
    : { project: value("project"), foundDate: value("foundDate") };
  return {
    ...source,
    location: value("location"),
    description: value("description"),
    owner: value("owner"),
    dueDate: value("dueDate"),
  };
}

export function updateRecord(
  role: Role,
  row: SafetyRecord,
  action: Action,
  note: string,
  checkedDate: string,
  signal: AbortSignal,
  reported: CheckReport | FixReport = {},
) {
  const body = { ...reported, action, version: row.version, note: note.trim() };
  return postRecord(
    role,
    row.stationId,
    `${kindOf(row)}/${encodeURIComponent(row.id)}/actions`,
    signal,
    action === "execute" ? { ...body, checkedDate } : body,
  );
}
