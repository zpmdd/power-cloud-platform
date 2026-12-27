import type { Role } from "@/lib/power";

export const eventTypes = {
  person: "人身",
  equipment: "设备",
  fire: "火灾",
  environment: "环境",
  nearMiss: "未遂",
  other: "其他",
};
export const accidentTypes = {
  person: "人身事故",
  equipment: "设备事故",
  traffic: "交通事故",
  fire: "火灾事故",
};
export const accidentOptions = { unrecorded: "未登记", ...accidentTypes };
export const eventStatuses = {
  reported: "已登记",
  analyzed: "已初步分析",
  investigated: "已调查",
  planned: "措施已记录",
  submitted: "待评估",
  returned: "已退回",
  evaluated: "待结案",
  closed: "已结案",
};
export const actionLabels = {
  report: "登记事件",
  correct: "更正基本资料",
  analyze: "记录初步分析",
  investigate: "记录调查结果",
  plan: "记录措施方案",
  submit: "提交落实记录",
  return: "退回补充",
  evaluate: "记录效果评估",
  close: "确认结案",
};
export const toolStatuses = { stored: "在库", testing: "送检", retired: "报废" };
export const dueLabels = {
  overdue: "已逾期",
  today: "今日到期",
  soon: "临近到期",
  later: "未临期",
  missing: "未登记日期",
};

export type Kind = "events" | "tools";
type Revision = { version: number; role: Role; at: string };
type Common = { id: string; stationId: string; version: number; project: string };
export type Incident = Common & {
  type: keyof typeof eventTypes;
  accidentType?: keyof typeof accidentTypes;
  status: keyof typeof eventStatuses;
  description: string;
  occurredAt: string;
  foundAt?: string;
  completedAt: string | null;
  actions: Exclude<keyof typeof actionLabels, "report" | "correct">[];
};
export type EventSnapshot = Omit<Incident, "actions"> & { registeredAt: string };
type EventRevision = Revision & { status: Incident["status"]; note: string } & (
    | { action: "correct"; before: EventSnapshot; after: EventSnapshot }
    | { action: Exclude<keyof typeof actionLabels, "correct"> }
  );
export type IncidentDetail = Incident & {
  history: EventRevision[];
};
type ToolFields = {
  project: string;
  code: string;
  name: string;
  model: string;
  serialNumber: string;
  location: string;
  status: keyof typeof toolStatuses;
  remarks: string;
  cycleMonths: number;
  lastCheckDate: string | null;
  nextCheckDate: string | null;
};
export type Tool = Common &
  ToolFields & {
    daysRemaining: number | null;
    dueStatus: keyof typeof dueLabels;
    loan?: { asOf: string; reason: string } & (
      | { state: "ready" | "blocked" }
      | { state: "borrowed"; loanId: string; borrower: string; borrowedAt: string }
    );
  };
export type Movement = { action: "borrow" | "return"; loanId: string; borrower: string; note: string };
export type ToolDetail = Tool & {
  history: (Revision & ToolFields & { movement?: Movement; toolImages?: string[]; inspectionReport?: string })[];
};
export type Detail = IncidentDetail | ToolDetail;
export type Results = {
  stationId: string;
  supportsLoans?: boolean;
  accidentCounts?: Partial<Record<keyof typeof accidentTypes, number>>;
  asOf: string;
  warningDays: number;
  items: (Incident | Tool)[];
  projects: string[];
};

export function mutation(kind: Kind, form: FormData, current?: Detail, editing = false) {
  const data: Record<string, unknown> = Object.fromEntries(form);
  if (current) data.version = current.version;
  if (kind === "events" && data.accidentType === "unrecorded") {
    if (editing && current && "description" in current && current.accidentType) data.accidentType = null;
    else delete data.accidentType;
  }
  if (kind === "events" && data.foundAt === "") {
    if (current && editing) data.foundAt = null;
    else delete data.foundAt;
  }
  if (editing && current && "description" in current) {
    // 表单会规范换行，未改动的导入文本保留原值。
    if (data.description === current.description.replace(/\r\n?/g, "\n")) delete data.description;
    if (data.project === current.project.replace(/[\r\n]/g, "")) delete data.project;
  }
  if (kind === "tools") {
    data.cycleMonths = Number(form.get("cycleMonths"));
    data.lastCheckDate = form.get("lastCheckDate") || null;
  }
  const method = current && (kind === "tools" || editing) ? "PUT" : "POST";
  const base = `equipment/${kind}`;
  const path = current ? `${base}/${encodeURIComponent(current.id)}${method === "POST" ? "/actions" : ""}` : base;
  return { path, change: { method, body: data } } as const;
}
