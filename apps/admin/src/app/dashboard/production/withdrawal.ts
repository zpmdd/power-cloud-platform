import { ApiError, isSnapshot, jsonRequest } from "@/lib/api";
import type { Role } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { receiptProgress } from "./dispatch-receipt";
import { type PlanCounts, type PlanTasks, planWorkRows } from "./plan-work-items-data";
import { type Plan, type ProductionTask, planPath, productionStatus, taskIssues, taskPath } from "./production";
import { sameValue } from "./task-items";

export type WithdrawalView = { task: ProductionTask; original: ProductionTask | null; candidate: boolean };
export type WithdrawalReceipt = { task: ProductionTask; counts: PlanCounts; tasks: ProductionTask[] };
type Confirmation = { reason: string; confirmedNotStarted: boolean; confirmedOfflineDrafts: boolean };

// 保留跨页勾选供原有操作使用。撤派只认唯一选中、仍在本页且内容未变的原单。
export function withdrawalTarget(selected: ProductionTask[], page: ProductionTask[], stationId: string) {
  if (selected.length !== 1) return;
  const [task] = selected;
  if (!task.id.startsWith("prod-")) return;
  const matches = page.filter((row) => row.id === task.id);
  if (task.stationId === stationId && matches.length === 1 && sameValue(matches[0], task)) return task;
}

export function withdrawalCheck(selected: ProductionTask, view: WithdrawalView) {
  const { task, original } = view;
  if (!task || !sameValue(task, selected)) return { issue: "当前工单与选中版本不一致，请刷新列表后重选。" };
  if (task.status !== "assigned" || taskIssues(task) || !isSnapshot(task.taskRevision))
    return { issue: "工单不在可核对的待执行阶段，或缺少当前办理依据。" };
  if (task.approvalRequestId || task.history[0]?.role === "reviewer")
    return { source: "预审下达", issue: "预审工单不在普通单张直派范围内。" };
  if (task.workYear || task.workTaskId || task.dispatchRemark !== undefined)
    return { source: "个性编排", issue: "编排任务不在普通单张直派范围内。" };
  if (!original || view.candidate !== true)
    return { issue: "未核实为本站未执行的普通单张直派。批量、导入、跨站及缺少首派凭据的工单不能在此撤派。" };
  const first = task.history[0];
  if (
    first.action !== "assign" ||
    first.role !== "operator" ||
    first.note !== task.planName ||
    first.planVersion !== task.planVersion ||
    !Number.isSafeInteger(task.planVersion) ||
    (task.planVersion ?? 0) <= 0 ||
    first.project !== task.project ||
    !task.project?.trim() ||
    first.description !== task.description ||
    typeof task.description !== "string" ||
    !receiptProgress(original, task).task ||
    !sameValue(original.history[0], first)
  )
    return { issue: "首次下达回执、原方案或计划日期与工单不符，请重新核对。" };
  return { source: "本站普通单张直派", original };
}

export function withdrawalReceipt(
  task: ProductionTask,
  original: ProductionTask,
  reason: string,
  saved: ProductionTask | null,
) {
  if (!saved || !Array.isArray(saved.history)) return false;
  const { taskRevision, ...before } = task;
  const last = saved.history.at(-1);
  return (
    isSnapshot(taskRevision) &&
    last?.action === "withdraw" &&
    productionStatus(saved) === "withdrawn" &&
    sameValue(saved, {
      ...before,
      readOnly: true,
      withdrawn: true,
      originalSchedule: { startDate: original.startDate, endDate: original.endDate },
      version: task.version + 1,
      history: [
        ...task.history,
        {
          action: "withdraw",
          role: "operator",
          at: last.at,
          note: reason,
          before: { startDate: task.startDate, endDate: task.endDate },
        },
      ],
    })
  );
}

// 原号不得只凭清单缺行认定。方案全量按已有口径重算，再核本站默认清单的同方案有效版本。
export function withdrawalReadback(
  saved: ProductionTask,
  detail: ProductionTask,
  tasks: ProductionTask[],
  plan: Plan,
  history: PlanTasks | null,
): WithdrawalReceipt | undefined {
  if (
    !sameValue(saved, detail) ||
    productionStatus(detail) !== "withdrawn" ||
    plan.stationId !== saved.stationId ||
    plan.id !== saved.planId ||
    history?.stationId !== plan.stationId ||
    history.planId !== plan.id ||
    !Array.isArray(history.tasks) ||
    !Array.isArray(tasks) ||
    tasks.some((row) => row.stationId !== plan.stationId || row.id === saved.id || row.withdrawn) ||
    !sameValue(
      history.tasks.find((row) => row.id === saved.id),
      detail,
    )
  )
    return;
  const { counts } = planWorkRows(plan, history.tasks, history.counts);
  if (!counts) return;
  const current = tasks.filter((row) => row.planId === plan.id);
  const versions = new Map(current.map((row) => [row.id, row.version]));
  if (
    counts.effective !== current.length ||
    versions.size !== current.length ||
    history.tasks.some((row) => !row.withdrawn && versions.get(row.id) !== row.version)
  )
    return;
  return { task: detail, counts, tasks };
}

export async function withdrawTask(
  signal: AbortSignal,
  role: Role,
  selected: ProductionTask,
  plan: Plan,
  view: WithdrawalView,
  input: Confirmation,
) {
  const { original } = withdrawalCheck(selected, view);
  const { stationId, id, version, taskRevision } = selected;
  const { confirmedNotStarted, confirmedOfflineDrafts } = input;
  const reason = trimFormText(input.reason);
  if (
    role !== "operator" ||
    !original ||
    stationId !== plan.stationId ||
    plan.id !== selected.planId ||
    !reason ||
    Array.from(reason).length > 1000 ||
    !confirmedNotStarted ||
    !confirmedOfflineDrafts
  )
    throw new ApiError("请重新核对原单、原因和两项确认。", 409);
  const path = `${taskPath(stationId)}/${encodeURIComponent(id)}`;
  const saved = await jsonRequest<ProductionTask>(role, `${path}/withdraw`, signal, {
    method: "POST",
    body: { version, taskRevision, reason, confirmedNotStarted, confirmedOfflineDrafts },
  });
  const pending = new ApiError("撤派结果尚未核实，请按原号查看，勿重复提交。", 502);
  if (!withdrawalReceipt(selected, original, reason, saved)) throw pending;
  try {
    const detail = await jsonRequest<ProductionTask>(role, path, signal);
    const tasks = await jsonRequest<ProductionTask[]>(role, taskPath(stationId), signal);
    const history = await jsonRequest<PlanTasks>(role, `${planPath(stationId, plan.id)}/tasks`, signal);
    const verified = withdrawalReadback(saved, detail, tasks, plan, history);
    if (verified) return verified;
  } catch {
    // 已收到写入回执。后续读取失败也须暂停办理，不按普通表单错误引导重发。
    throw pending;
  }
  throw pending;
}
