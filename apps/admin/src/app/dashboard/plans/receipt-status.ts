import { jsonRequest, stationPath } from "@/lib/api";
import type { InspectionPeriod, Role } from "@/lib/power";

import { samePeriod } from "../tasks/_components/plan-period";
import { hasTaskHistory } from "../tasks/_components/task-history";
import type { PlannedTask } from "./plan-dates";

type Withdrawal = { action: "withdraw"; role: "operator"; at: string; note: string; before: InspectionPeriod };
type Source = PlannedTask & { inspectionSnapshot?: string };
type Retained = Omit<Source, "history"> & {
  history: (PlannedTask["history"][number] | Withdrawal)[];
  withdrawn?: boolean;
  withdrawalUnverified?: boolean;
  readOnly?: boolean;
  originalSchedule?: InspectionPeriod;
};
type OriginalCheck = { task: Retained; original: PlannedTask | null; candidate: boolean };
export type ReceiptState =
  | { kind: "effective"; task: PlannedTask }
  | { kind: "withdrawn"; task: Retained; event: Withdrawal }
  | { kind: "pending"; withdrawalUnverified?: boolean };

function matchesSource(receipt: Source, current: Retained | null) {
  return (
    current?.stationId === receipt.stationId &&
    current.id === receipt.id &&
    current.planId === receipt.planId &&
    current.planVersion === receipt.planVersion &&
    current.title === receipt.title &&
    current.workPlan === receipt.workPlan &&
    current.cycle === receipt.cycle &&
    current.workYear === receipt.workYear &&
    current.occurrence === receipt.occurrence &&
    current.inspectionSnapshot === receipt.inspectionSnapshot &&
    !current.historyIncomplete &&
    !current.itemsIncomplete &&
    JSON.stringify(current.inspectionItems) === JSON.stringify(receipt.inspectionItems) &&
    Array.isArray(current.history) &&
    JSON.stringify(current.history[0]) === JSON.stringify(receipt.history[0])
  );
}

// 首次批派回执冻结在 V1。只拿原号和首派内容核对，不要求调期后的当前日期仍等于首派日。
export function receiptState(receipt: PlannedTask, active: PlannedTask[], check?: OriginalCheck): ReceiptState {
  const pending = { kind: "pending" } as const;
  if (receipt.version !== 1 || !hasTaskHistory(receipt) || !receipt.plannedDate) return pending;
  const matches = active.filter((row) => row.id === receipt.id);
  if (matches.length) {
    const [task] = matches;
    if (matches.length !== 1 || !matchesSource(receipt, task) || !hasTaskHistory(task)) return pending;
    const next = task.history[1];
    if (!samePeriod(receipt, next?.action === "reschedule" ? next.before : task)) return pending;
    return { kind: "effective", task };
  }
  if (
    check?.task?.stationId === receipt.stationId &&
    check.task.id === receipt.id &&
    check.task.withdrawalUnverified === true
  )
    return { kind: "pending", withdrawalUnverified: true };
  if (!check?.original || check.candidate !== false) return pending;
  const { task, original } = check;
  if (
    !matchesSource(receipt, original) ||
    original.version !== 1 ||
    !hasTaskHistory(original) ||
    !samePeriod(receipt, original) ||
    !matchesSource(receipt, task) ||
    task.withdrawn !== true ||
    task.readOnly !== true ||
    task.withdrawalUnverified ||
    task.status !== "assigned" ||
    !task.originalSchedule ||
    !samePeriod(task.originalSchedule, receipt) ||
    task.version !== task.history.length
  )
    return pending;
  const event = task.history.at(-1);
  if (
    event?.action !== "withdraw" ||
    event.role !== "operator" ||
    !event.before ||
    !samePeriod(event.before, task) ||
    typeof event.note !== "string" ||
    !event.note.trim() ||
    !Number.isFinite(Date.parse(event.at))
  )
    return pending;
  return { kind: "withdrawn", task, event };
}

export async function readReceipts(role: Role, station: string, receipts: PlannedTask[], signal: AbortSignal) {
  const active = await jsonRequest<PlannedTask[]>(role, stationPath(station, "tasks"), signal);
  if (!Array.isArray(active) || active.some((task) => !task || task.stationId !== station))
    throw new Error("有效清单与本站不符");
  return Promise.all(
    receipts.map(async (receipt): Promise<ReceiptState> => {
      if (receipt.stationId !== station) return { kind: "pending" };
      if (active.some((task) => task.id === receipt.id)) return receiptState(receipt, active);
      const path = stationPath(station, `tasks/${encodeURIComponent(receipt.id)}/withdrawal`);
      try {
        const check = await jsonRequest<OriginalCheck>(role, path, signal);
        return receiptState(receipt, active, check);
      } catch {
        // 旧服务可能没有原号入口。保留该行首派回执，不影响其他行。
        return { kind: "pending" };
      }
    }),
  );
}
