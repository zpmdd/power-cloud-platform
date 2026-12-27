import { jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import type { DispatchItem, Plan } from "./production";

export const requestStates = { pending: "待预审", returned: "已退回", approved: "已通过" };
export const requestActions = { submit: "提请预审", return: "预审退回", resubmit: "修改重送", approve: "通过并下达" };

export function displayApprovalNote(value?: string) {
  if (!value) return "未填写意见";
  return trimFormText(value) ? value : "原记录仅含不可见字符";
}

type RecordFields = DispatchItem &
  Pick<Plan, "title" | "category" | "cycle" | "description"> & {
    items?: Plan["items"];
    project?: string;
    planName: string;
    status: keyof typeof requestStates;
    version: number;
    note: string;
    taskId: string | null;
  };

export type ApprovalRequest = RecordFields & {
  id: string;
  requestId?: string;
  stationId: string;
  history?: (RecordFields & {
    createdPlan?: boolean;
    action: keyof typeof requestActions;
    role: "operator" | "reviewer";
    at: string;
  })[];
};

export function requestPlanNumber({ planId }: Pick<RecordFields, "planId">) {
  return planId ? `#${planId}` : "编号未记录";
}

export function requestPlanLabel(row: Pick<RecordFields, "planName" | "planId">) {
  return `${row.planName || "名称未记录"} · ${requestPlanNumber(row)}`;
}

export function requestPlanTitle(row: Pick<RecordFields, "planName" | "planId" | "planVersion">) {
  return `${requestPlanLabel(row)} · ${row.planVersion ? `方案 V${row.planVersion}` : "方案版本未记录"}`;
}

export function requestDates({ startDate, endDate }: Pick<RecordFields, "startDate" | "endDate">) {
  return `${startDate || "未记录"} 至 ${endDate || "未记录"}`;
}

export function requestPath(stationId: string, id?: string) {
  return stationPath(stationId, id ? `production/requests/${encodeURIComponent(id)}` : "production/requests");
}

export function availableActions(role: Role, stationId: string, request: ApprovalRequest, plans: Plan[]) {
  const sameStation = request.stationId === stationId;
  const current = plans.find((plan) => plan.stationId === stationId && plan.id === request.planId);
  const review = sameStation && role === "reviewer" && request.status === "pending";
  const resubmit = sameStation && role === "operator" && request.status === "returned";
  const outdated = !current?.version || current.enabled === false || current.version !== request.planVersion;
  return { review, resubmit, outdated, approve: review && !outdated };
}

type Submission = DispatchItem & { note: string; requestId: string };
type Decision = { note: string } & ({ action: "approve" | "return" } | ({ action: "resubmit" } & DispatchItem));

export function submitRequest(signal: AbortSignal, role: Role, stationId: string, fields: Submission) {
  return jsonRequest<ApprovalRequest>(role, requestPath(stationId), signal, {
    method: "POST",
    body: { ...fields, note: trimFormText(fields.note) },
  });
}

export function actOnRequest(signal: AbortSignal, role: Role, request: ApprovalRequest, decision: Decision) {
  return jsonRequest<ApprovalRequest>(role, `${requestPath(request.stationId, request.id)}/actions`, signal, {
    method: "POST",
    body: { ...decision, version: request.version, note: trimFormText(decision.note) },
  });
}
