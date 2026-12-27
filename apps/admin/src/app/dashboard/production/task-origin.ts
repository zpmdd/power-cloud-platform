import { matchesIssuedTask } from "./approval-batch";
import { filled, hasApprovalHistory } from "./approval-history";
import type { ApprovalRequest } from "./preapproval";
import { type ProductionTask, taskTab } from "./production";

export type ExecutionOrigin = { version: number; at: string };

// 预审通过是下达依据，不改变工单的执行状态。调期单仍按首次下达的计划核对。
export function executionOrigins(stationId: string, tasks: ProductionTask[], requests?: ApprovalRequest[]) {
  const origins = new Map<ProductionTask, ExecutionOrigin>();
  if (!Array.isArray(requests)) return origins;
  const candidates = new Map(
    tasks
      .filter((task) => task.stationId === stationId && taskTab(task) === "execute" && filled(task.approvalRequestId))
      .map((task) => [task.id, task]),
  );
  for (const row of requests) {
    if (row?.stationId !== stationId || row.status !== "approved" || !row.taskId) continue;
    const task = candidates.get(row.taskId);
    if (!task || !hasApprovalHistory(row) || !matchesIssuedTask(row, task)) continue;
    const event = row.history?.at(-1);
    if (event?.action === "approve") origins.set(task, { version: event.version, at: event.at });
  }
  return origins;
}
