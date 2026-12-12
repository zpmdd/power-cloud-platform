import type { Role } from "@/lib/power";

export const eventTypes = {
  person: "人身",
  equipment: "设备",
  fire: "火灾",
  environment: "环境",
  nearMiss: "未遂",
  other: "其他",
};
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
  status: keyof typeof eventStatuses;
  description: string;
  occurredAt: string;
  foundAt?: string;
  completedAt: string | null;
  actions: Exclude<keyof typeof actionLabels, "report">[];
};
export type IncidentDetail = Incident & {
  history: (Revision & { action: keyof typeof actionLabels; status: Incident["status"]; note: string })[];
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
  };
export type ToolDetail = Tool & { history: (Revision & ToolFields)[] };
export type Detail = IncidentDetail | ToolDetail;
export type Results = {
  stationId: string;
  asOf: string;
  warningDays: number;
  items: (Incident | Tool)[];
  projects: string[];
};

export function mutation(kind: Kind, form: FormData, current?: Detail) {
  const data: Record<string, unknown> = Object.fromEntries(form);
  if (current) data.version = current.version;
  if (kind === "events" && data.foundAt === "") delete data.foundAt;
  if (kind === "tools") {
    data.cycleMonths = Number(form.get("cycleMonths"));
    data.lastCheckDate = form.get("lastCheckDate") || null;
  }
  const method = kind === "tools" && current ? "PUT" : "POST";
  const base = `equipment/${kind}`;
  const path = current ? `${base}/${current.id}${kind === "events" ? "/actions" : ""}` : base;
  return { path, change: { method, body: data } } as const;
}
