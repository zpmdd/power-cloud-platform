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
export const activeToolStatuses = { stored: "在库", testing: "送检" };
export const toolStatuses = { ...activeToolStatuses, retired: "报废" };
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

// 台账按版保存备注，没有单独的报废原因字段。原备注随本版保留。
export function retirementRemarks(tool: Tool, reason: string) {
  return `${tool.remarks ? `${tool.remarks}\n` : ""}报废原因 · ${reason.trim()}`;
}

export function retirementBlock(tool: Tool): string | undefined {
  if (tool.loan?.state === "borrowed") return "已领用，请先归还";
  if (tool.status === "retired") return "已报废，台账已保留";
  if (
    !(tool.loan?.state === "ready" || tool.loan?.state === "blocked") ||
    !Object.hasOwn(activeToolStatuses, tool.status) ||
    !tool.id ||
    !tool.code ||
    typeof tool.remarks !== "string" ||
    !Number.isSafeInteger(tool.version) ||
    tool.version < 1
  )
    return "请先核对台账版本和领用状态";
  return Array.from(retirementRemarks(tool, "")).length >= 1000 ? "原备注没有足够空间追加报废原因" : undefined;
}

export function matchesToolVersion(original: Tool, current: ToolDetail) {
  const last = Array.isArray(current.history) && current.history.at(-1);
  const fields = [
    "version",
    "status",
    "remarks",
    "project",
    "code",
    "name",
    "model",
    "serialNumber",
    "location",
    "cycleMonths",
    "lastCheckDate",
    "nextCheckDate",
  ] as const;
  return (
    !!last &&
    original.stationId === current.stationId &&
    original.id === current.id &&
    current.history.length === current.version &&
    fields.every((key) => original[key] === current[key] && last[key] === current[key])
  );
}

export { matchesToolVersion as retirementTarget };

export function inspectable(tool: Tool) {
  return (
    !!tool.id &&
    !!tool.code &&
    Number.isSafeInteger(tool.version) &&
    tool.version > 0 &&
    Object.hasOwn(activeToolStatuses, tool.status) &&
    Number.isInteger(tool.cycleMonths) &&
    tool.cycleMonths >= 1 &&
    tool.cycleMonths <= 120
  );
}

export function inspectionReceipt(tool: ToolDetail, body: Record<string, unknown>, saved: Detail | null) {
  const { version, lastCheckDate, inspectionReport } = body;
  if (
    !saved ||
    !("code" in saved) ||
    version !== tool.version ||
    typeof lastCheckDate !== "string" ||
    !lastCheckDate ||
    typeof inspectionReport !== "string" ||
    !inspectionReport ||
    !saved.nextCheckDate
  )
    return false;
  // 沿用台账的自然月口径，目标月没有同一日时取月末。
  const [year, month, day] = lastCheckDate.split("-").map(Number);
  const next = new Date(Date.UTC(year, month + tool.cycleMonths, 0));
  next.setUTCDate(Math.min(day, next.getUTCDate()));
  if (!Number.isFinite(next.getTime())) return false;
  const expected = {
    ...tool,
    version: tool.version + 1,
    lastCheckDate,
    nextCheckDate: next.toISOString().slice(0, 10),
  };
  if (!matchesToolVersion(expected, saved)) return false;
  const last = saved.history.at(-1);
  return (
    last?.role === "operator" &&
    !last.movement &&
    !last.toolImages &&
    last.inspectionReport === inspectionReport &&
    tool.history.every((previous, index) => {
      const row = saved.history[index];
      return (
        row?.version === previous.version &&
        row.lastCheckDate === previous.lastCheckDate &&
        row.nextCheckDate === previous.nextCheckDate &&
        row.cycleMonths === previous.cycleMonths &&
        row.inspectionReport === previous.inspectionReport
      );
    })
  );
}

export function retirementReceipt(tool: ToolDetail, remarks: string, saved: Detail | null) {
  if (!saved || !("code" in saved) || saved.loan?.state !== "blocked") return false;
  if (!matchesToolVersion({ ...tool, version: tool.version + 1, status: "retired", remarks }, saved)) return false;
  const last = saved.history.at(-1);
  return last?.role === "operator" && !last.movement && !last.inspectionReport && !last.toolImages;
}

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
    if (form.has("cycleMonths")) data.cycleMonths = Number(form.get("cycleMonths"));
    if (form.has("lastCheckDate")) data.lastCheckDate = form.get("lastCheckDate") || null;
  }
  const method = current && (kind === "tools" || editing) ? "PUT" : "POST";
  const base = `equipment/${kind}`;
  const path = current ? `${base}/${encodeURIComponent(current.id)}${method === "POST" ? "/actions" : ""}` : base;
  return { path, change: { method, body: data } } as const;
}
