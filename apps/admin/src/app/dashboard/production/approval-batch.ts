import { ApiError, errorMessage, jsonRequest } from "@/lib/api";
import type { Role } from "@/lib/power";
import { stripServiceText, trimFormText } from "@/lib/service-text";

import { filled, hasApprovalHistory, sameItems, sameSnapshot } from "./approval-history";
import { type ApprovalRequest, requestPath } from "./preapproval";
import {
  availablePlans,
  hasTaskHistory,
  type Plan,
  type Production,
  type ProductionTask,
  taskPath,
} from "./production";

export type BatchAction = "approve" | "return";
export type ApprovalBatch = {
  stationId: string;
  requestId: string;
  action: BatchAction;
  note: string;
  requests: ApprovalRequest[];
};

export function batchEnabled(production: Production, stationId: string, role: Role) {
  return role === "reviewer" && production.stationId === stationId && production.batchApproval === true;
}

export function pendingApproval(row: ApprovalRequest, stationId: string) {
  return (
    row.stationId === stationId &&
    row.status === "pending" &&
    filled(row.id) &&
    trimFormText(row.id) === row.id &&
    filled(row.requestId) &&
    hasApprovalHistory(row)
  );
}

export function canIssue(row: ApprovalRequest, plans: Plan[]) {
  const found = plans.filter((plan) => plan.stationId === row.stationId && plan.id === row.planId);
  const plan = found[0];
  return (
    found.length === 1 &&
    plan.enabled !== false &&
    plan.version === row.planVersion &&
    plan.name === row.planName &&
    plan.title === row.title &&
    plan.category === row.category &&
    plan.cycle === row.cycle &&
    (row.description === undefined || plan.description === row.description) &&
    sameItems(row.items, plan.items)
  );
}

export function validBatchNote(action: BatchAction, note: string) {
  return Array.from(note).length <= 1000 && (action === "approve" || (action === "return" && filled(note)));
}

// 办理后原申请可能已重送。逐版核对当时的历史，申请号与首次请求号不能互换。
function includesHistory(row: ApprovalRequest, earlier: ApprovalRequest) {
  return (
    row.stationId === earlier.stationId &&
    row.id === earlier.id &&
    row.requestId === earlier.requestId &&
    row.version >= earlier.version &&
    hasApprovalHistory(row) &&
    earlier.history?.every((previous, i) => {
      const event = row.history?.[i];
      return (
        !!event &&
        event.version === previous.version &&
        event.action === previous.action &&
        event.status === previous.status &&
        event.role === previous.role &&
        event.at === previous.at &&
        event.note === previous.note &&
        event.taskId === previous.taskId &&
        event.createdPlan === previous.createdPlan &&
        sameSnapshot(event, previous)
      );
    })
  );
}

function validSources(batch: ApprovalBatch) {
  const { requests, stationId } = batch;
  return (
    requests.length > 0 &&
    requests.every((row) => pendingApproval(row, stationId)) &&
    new Set(requests.map((row) => row.id)).size === requests.length &&
    new Set(requests.map((row) => row.requestId)).size === requests.length
  );
}

export function matchesBatch(batch: ApprovalBatch, receipt: ApprovalBatch | null) {
  if (
    !receipt ||
    receipt.stationId !== batch.stationId ||
    receipt.requestId !== batch.requestId ||
    receipt.action !== batch.action ||
    receipt.note !== stripServiceText(batch.note) ||
    !Array.isArray(receipt.requests) ||
    receipt.requests.length !== batch.requests.length ||
    !validSources(batch)
  )
    return false;
  const issued = new Set<string>();
  return batch.requests.every((source, i) => {
    const row = receipt.requests[i];
    if (
      !row ||
      row.version !== source.version + 1 ||
      !includesHistory(row, source) ||
      row.note !== source.note ||
      !sameSnapshot(row, source)
    )
      return false;
    const last = row.history?.at(-1);
    if (!last || last.action !== batch.action || last.note !== receipt.note || last.createdPlan !== undefined)
      return false;
    if (batch.action === "return") return row.status === "returned" && row.taskId === null;
    if (row.status !== "approved" || !filled(row.taskId) || issued.has(row.taskId)) return false;
    issued.add(row.taskId);
    return true;
  });
}

export function matchesIssuedTask(row: ApprovalRequest, task: ProductionTask | null) {
  if (
    !task ||
    !filled(row.taskId) ||
    task.id !== row.taskId ||
    task.stationId !== row.stationId ||
    task.approvalRequestId !== row.id ||
    !hasTaskHistory(task)
  )
    return false;
  const first = task.history[0];
  if (
    first.action !== "assign" ||
    first.role !== "reviewer" ||
    first.approvalRequestId !== row.id ||
    first.planVersion !== row.planVersion ||
    first.note !== row.planName ||
    first.description !== row.description ||
    !filled(first.project) ||
    first.project !== task.project
  )
    return false;
  // 项目部取实际派发时的档案。工单可在下达后调期，需回到第一次调期之前的计划。
  const dates = task.history.find((event) => event.action === "reschedule")?.before ?? task;
  return (
    task.planVersion === row.planVersion &&
    sameSnapshot(
      {
        ...task,
        planVersion: task.planVersion,
        project: row.project,
        startDate: dates.startDate,
        endDate: dates.endDate,
      },
      row,
    )
  );
}

type Outcome =
  | { kind: "saved"; receipt: ApprovalBatch }
  | { kind: "conflict" | "rejected" | "unknown"; message: string };

async function verifyRequests(signal: AbortSignal, role: Role, batch: ApprovalBatch, before: boolean) {
  for (const [index, row] of batch.requests.entries()) {
    const reference = `第 ${index + 1} 项，申请 #${row.id}`;
    const current = await jsonRequest<ApprovalRequest>(role, requestPath(batch.stationId, row.id), signal);
    if (!current || !includesHistory(current, row) || (before && current.version !== row.version)) {
      throw new ApiError(`${reference} 的编号、版本或历史已变更，请重新核对。`, 409);
    }
    if (!before && row.taskId) {
      const path = `${taskPath(batch.stationId)}/${encodeURIComponent(row.taskId)}`;
      const task = await jsonRequest<ProductionTask>(role, path, signal);
      if (!matchesIssuedTask(row, task)) throw new ApiError(`${reference} 的工单与下达记录不一致。`, 502);
    }
  }
}

// 首次办理前复核列表与详情。写入后任何未核实的结果都只允许按原批次号查询。
export async function reviewApprovalBatch(
  signal: AbortSignal,
  role: Role,
  production: Production,
  batch: ApprovalBatch,
  mode: "submit" | "check",
): Promise<Outcome> {
  const { stationId, action, note, requestId, requests } = batch;
  const conflict = { kind: "conflict", message: "批量预审权限、申请或方案已变化，请刷新后重新核对。" } as const;
  if (
    !batchEnabled(production, stationId, role) ||
    !validSources(batch) ||
    !validBatchNote(action, note) ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(requestId)
  )
    return conflict;
  const path = `${requestPath(stationId)}/review`;
  let receipt: ApprovalBatch;
  if (mode === "submit") {
    const candidates = availablePlans(production);
    if (action === "approve" && !requests.every((row) => canIssue(row, candidates))) return conflict;
    try {
      await verifyRequests(signal, role, batch, true);
    } catch (error) {
      const stale = error instanceof ApiError && [403, 404, 409].includes(error.status);
      return { kind: stale ? "conflict" : "rejected", message: `尚未提交。${errorMessage(error)}` };
    }
    const items = requests.map(({ id, version }) => ({ id, version }));
    try {
      receipt = await jsonRequest<ApprovalBatch>(role, path, signal, {
        method: "POST",
        body: { requestId, action, note, items },
      });
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
        return { kind: error.status === 400 ? "rejected" : "conflict", message: `整批未保存。${errorMessage(error)}` };
      }
      return { kind: "unknown", message: errorMessage(error) };
    }
  } else {
    try {
      receipt = await jsonRequest<ApprovalBatch>(role, `${path}/${encodeURIComponent(requestId)}`, signal);
    } catch (error) {
      const missing = error instanceof ApiError && error.status === 404;
      return { kind: "unknown", message: missing ? "暂未查到原批次回执，请稍后再次核对。" : errorMessage(error) };
    }
  }
  try {
    if (!matchesBatch(batch, receipt))
      return { kind: "unknown", message: "回执与本批次的申请、顺序或预审结果不一致。" };
    await verifyRequests(signal, role, receipt, false);
    return { kind: "saved", receipt };
  } catch (error) {
    return { kind: "unknown", message: `申请或工单尚未核实。${errorMessage(error)}` };
  }
}
