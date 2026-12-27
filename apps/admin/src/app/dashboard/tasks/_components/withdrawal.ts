import { ApiError, identityState, isSnapshot, jsonRequest, stationPath } from "@/lib/api";
import type { InspectionReading, Role, Task } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import type { Inspection } from "../../inspections/inspection";
import type { PlannedTask } from "../../plans/plan-dates";
import { sameValue } from "../../production/task-items";
import { requireTaskScope } from "./photo-originals";
import { type AdjustableTask, canAdjustPlan } from "./task-action";
import { hasWithdrawal, verifiedWithdrawal } from "./task-history";

export type WithdrawalView = {
  task: InspectionReading;
  original: PlannedTask | null;
  candidate: boolean;
  source?: "single" | "import";
};
export type Confirmation = { reason: string; confirmedNotStarted: boolean; confirmedOfflineDrafts: boolean };

// 这里只决定能否按原号核对。清单中的待执行状态和版本依据不足以确认撤派。
export function canCheckWithdrawal(task: Task, stationId: string): task is AdjustableTask {
  return (
    canAdjustPlan(task, stationId) &&
    isSnapshot(task.inspectionSnapshot) &&
    task.history[0].note === task.title &&
    Array.isArray(task.answers)
  );
}

export function withdrawalTarget(selected: Task[], page: Task[], stationId: string) {
  if (selected.length !== 1) return;
  const [task] = selected;
  if (page.includes(task) && canCheckWithdrawal(task, stationId)) return task;
}

function period(task: PlannedTask) {
  return { plannedDate: task.plannedDate, plannedEndDate: task.plannedEndDate ?? task.plannedDate };
}

export function withdrawalCheck(selected: AdjustableTask, view: WithdrawalView) {
  const { task, original, source } = view;
  if (!task || task.stationId !== selected.stationId || task.id !== selected.id)
    return { issue: "未核对到本站原号，请刷新清单。" };
  if (hasWithdrawal(task)) return { issue: "原号已有留存标记，请到撤派留存核对，不可重复办理。" };
  if (view.candidate !== true || !original || !source)
    return { issue: "首派凭据、派发来源或历史引用未核清，仅保留原记录。关联旧电量消息缺少发生时间时也不能撤派。" };
  if (
    !canCheckWithdrawal(selected, task.stationId) ||
    task.taskRevision !== selected.taskRevision ||
    !sameValue(task, selected)
  )
    return { issue: "原单或当前版本已变化，请刷新清单后重新核对。" };

  const { taskRevision, ...issued } = selected;
  const next = selected.history[1];
  const first = next?.action === "reschedule" ? next.before : period(selected);
  if (
    !sameValue(
      { ...original, ...period(original) },
      { ...issued, ...first, version: 1, history: [selected.history[0]] },
    )
  )
    return { issue: "首派计划或原项目与当前履历不符，仅可查看原记录。" };
  const direct = "workYear" in original || "occurrence" in original;
  if (source === "single" && direct) return { original, source: "单张派发" };
  if (source === "import" && !direct) return { original, source: "导入派发 · 首版回执已核对" };
  return { issue: "派发来源与原件不符，仅可查看原记录。" };
}

export function confirmed(input: Confirmation) {
  return (
    !!trimFormText(input.reason) &&
    Array.from(input.reason).length <= 1000 &&
    input.confirmedNotStarted === true &&
    input.confirmedOfflineDrafts === true
  );
}

export function withdrawalReceipt(
  task: AdjustableTask,
  original: PlannedTask,
  reason: string,
  saved: InspectionReading,
) {
  const { taskRevision, ...before } = task;
  return (
    !!saved &&
    verifiedWithdrawal(saved) &&
    sameValue(saved, {
      ...before,
      version: task.version + 1,
      withdrawn: true,
      readOnly: true,
      originalSchedule: period(original),
      history: [
        ...task.history,
        {
          action: "withdraw",
          role: "operator",
          at: saved.history.at(-1)?.at,
          note: reason,
          before: period(task),
        },
      ],
    })
  );
}

export function withdrawalReadback(saved: InspectionReading, history: InspectionReading & Inspection, active: Task[]) {
  return (
    Array.isArray(active) &&
    active.every((row) => row && row.stationId === saved.stationId && row.id !== saved.id && !hasWithdrawal(row)) &&
    sameValue(history, {
      ...saved,
      assignedAt: saved.history[0].at,
      updatedAt: saved.history.at(-1)?.at,
      submitCount: 0,
      returnCount: 0,
    })
  );
}

export async function withdrawInspection(
  signal: AbortSignal,
  role: Role,
  task: AdjustableTask,
  view: WithdrawalView,
  input: Confirmation,
) {
  const { stationId, id, version, taskRevision } = task;
  const { account } = identityState.getState();
  requireTaskScope(account, role, stationId, signal);
  const { original } = withdrawalCheck(task, view);
  if (role !== "operator" || !original || !confirmed(input))
    throw new ApiError("请重新核对本站原单、原因及两项确认。", 409);
  const key = encodeURIComponent(id);
  const { confirmedNotStarted, confirmedOfflineDrafts } = input;
  const reason = trimFormText(input.reason);
  const saved = await jsonRequest<InspectionReading>(role, stationPath(stationId, `tasks/${key}/withdraw`), signal, {
    method: "POST",
    body: { version, taskRevision, reason, confirmedNotStarted, confirmedOfflineDrafts },
  });
  // 写后只读复核。清单缺行不能证明已撤派，回查未完成也不能重发。
  const pending = new ApiError("撤派结果尚未核实，请按原号查看，勿重复提交。", 502);
  if (!withdrawalReceipt(task, original, reason, saved)) throw pending;
  try {
    requireTaskScope(account, role, stationId, signal);
    const history = await jsonRequest<InspectionReading & Inspection>(
      role,
      stationPath(stationId, `inspections/${key}/history`),
      signal,
    );
    requireTaskScope(account, role, stationId, signal);
    const active = await jsonRequest<Task[]>(role, stationPath(stationId, "tasks"), signal);
    requireTaskScope(account, role, stationId, signal);
    if (withdrawalReadback(saved, history, active)) return { saved, active };
  } catch {
    throw pending;
  }
  throw pending;
}
