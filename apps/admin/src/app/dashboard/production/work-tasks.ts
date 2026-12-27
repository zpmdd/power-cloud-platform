import { ApiError, jsonRequest } from "@/lib/api";
import type { Role } from "@/lib/power";

import { sameItems } from "./approval-history";
import type { DirectoryRow } from "./plan-directory";
import { currentWorkTasks, type Plan, type PlanFields, planPath, type WorkTask } from "./production";

export type WorkRow = DirectoryRow & { task?: WorkTask; span?: number };

// 只有明确选主任务才使用顶层字段。旧追加号退出后，原选择和编辑目标一并失效。
export function selectedWork(plan?: Plan, taskId?: string) {
  const activeTask = plan && taskId ? currentWorkTasks(plan).find((row) => row.id === taskId) : undefined;
  return { activeTask, work: taskId ? activeTask : plan };
}

// 主任务沿用方案原有字段。先限定方案和标题，再按方案内类别计算合并行数。
export function taskRows(plans: Plan[], planId: string, query: string) {
  const rows: WorkRow[] = [];
  const keyword = query.trim();
  for (const plan of plans) {
    if (planId && plan.id !== planId) continue;
    const groups = new Map<string, WorkRow[]>();
    for (const task of [undefined, ...currentWorkTasks(plan)]) {
      const work = task ?? plan;
      if (!work.title.includes(keyword)) continue;
      const group = groups.get(work.category) ?? [];
      group.push({ key: JSON.stringify([plan.id, task?.id]), type: "production", plan, task });
      groups.set(work.category, group);
    }
    for (const group of groups.values()) {
      group[0].span = group.length;
      rows.push(...group);
    }
  }
  return rows;
}

export async function saveWorkTask(
  signal: AbortSignal,
  role: Role,
  plan: Plan,
  fields: PlanFields,
  reason: string,
  id?: string,
) {
  const { title, category, cycle, months, items } = fields;
  const saved = await jsonRequest<Plan>(role, planPath(plan.stationId, plan.id), signal, {
    method: "PUT",
    body: { version: plan.version, reason: reason.trim(), workTask: { id, title, category, cycle, months, items } },
  });
  const rows = saved.workTasks;
  const task = id ? rows?.find((row) => row.id === id) : rows?.at(-1);
  if (
    saved.stationId !== plan.stationId ||
    saved.id !== plan.id ||
    saved.version !== (plan.version ?? 0) + 1 ||
    !task?.id ||
    rows?.length !== (plan.workTasks?.length ?? 0) + (id ? 0 : 1) ||
    task.title !== title ||
    task.category !== category ||
    task.cycle !== cycle ||
    JSON.stringify(task.months) !== JSON.stringify(months) ||
    !sameItems(task.items, items)
  )
    throw new ApiError("任务保存回执与所选方案不符，请刷新核对。", 409);
  return { plan: saved, taskId: task.id };
}
