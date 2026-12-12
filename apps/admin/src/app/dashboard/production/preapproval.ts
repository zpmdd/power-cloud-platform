import { jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import type { DispatchItem, Plan } from "./production";

export const requestStates = { pending: "待预审", returned: "已退回", approved: "已通过" };
export const requestActions = { submit: "提请预审", return: "预审退回", resubmit: "修改重送", approve: "通过并下达" };

type RecordFields = DispatchItem &
  Pick<Plan, "title" | "category" | "cycle" | "items" | "description"> & {
    project?: string;
    planName: string;
    status: keyof typeof requestStates;
    version: number;
    note: string;
    taskId: string | null;
  };

export type ApprovalRequest = RecordFields & {
  id: string;
  stationId: string;
  history: (RecordFields & {
    action: keyof typeof requestActions;
    role: "operator" | "reviewer";
    at: string;
  })[];
};

export function requestPath(stationId: string, id?: string) {
  return stationPath(stationId, id ? `production/requests/${encodeURIComponent(id)}` : "production/requests");
}

export function availableActions(role: Role, stationId: string, request: ApprovalRequest, plans: Plan[]) {
  const sameStation = request.stationId === stationId;
  const current = plans.find((plan) => plan.stationId === stationId && plan.id === request.planId);
  const review = sameStation && role === "reviewer" && request.status === "pending";
  const resubmit = sameStation && role === "operator" && request.status === "returned";
  const outdated = current?.version !== request.planVersion;
  return { review, resubmit, outdated, approve: review && !outdated };
}

type Submission = DispatchItem & { note: string; requestId: string };
type Decision = { note: string } & ({ action: "approve" | "return" } | ({ action: "resubmit" } & DispatchItem));

export function submitRequest(signal: AbortSignal, role: Role, stationId: string, fields: Submission) {
  return jsonRequest<ApprovalRequest>(role, requestPath(stationId), signal, {
    method: "POST",
    body: { ...fields, note: fields.note.trim() },
  });
}

export function actOnRequest(signal: AbortSignal, role: Role, request: ApprovalRequest, decision: Decision) {
  return jsonRequest<ApprovalRequest>(role, `${requestPath(request.stationId, request.id)}/actions`, signal, {
    method: "POST",
    body: { ...decision, version: request.version, note: decision.note.trim() },
  });
}
