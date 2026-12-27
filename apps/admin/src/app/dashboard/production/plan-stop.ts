import { ApiError, isSnapshot, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { filled } from "./approval-history";
import { type PlanCounts, type PlanTasks, planWorkRows } from "./plan-work-items-data";
import {
  currentWorkTasks,
  type Plan,
  type PlanRevision,
  type Production,
  planPath,
  type Schedule,
  validHistoryTime,
  validSchedule,
  type WorkTask,
} from "./production";
import { sameValue, validFrozenItems } from "./task-items";
import type { WorkRow } from "./work-tasks";

type VersionedPlan = Plan & { version: number };
type PendingReference = { id: string; version: number; planVersion: number } & Partial<Schedule>;
export type PlanChange = { action: "stopDispatch"; task?: never } | { action: "retireWorkTask"; task: WorkTask };
export type StopImpact = {
  plan: VersionedPlan;
  workTaskId?: string;
  workTaskCount: number;
  itemCount: number;
  counts: PlanCounts | null;
  inProgressCount: number | null;
  pending: PendingReference[] | null;
  pendingCount: number | null;
  impactSnapshot: string | null;
};

function positive(value: number | undefined): value is number {
  return Number.isSafeInteger(value) && (value ?? 0) > 0;
}

// 勾选可跨页，工具栏只接受本页唯一勾选。行内入口直接传本行，不读取勾选或预览。
function currentRow(selection: string[] | WorkRow, page: WorkRow[], stationId: string, available: ReadonlySet<Plan>) {
  if (Array.isArray(selection) && selection.length !== 1) return;
  const row = Array.isArray(selection) ? page.find((entry) => entry.key === selection[0]) : selection;
  if (row?.type !== "production" || !page.includes(row)) return;
  const { plan } = row;
  if (
    plan.stationId === stationId &&
    filled(plan.id) &&
    filled(plan.name) &&
    positive(plan.version) &&
    plan.version < Number.MAX_SAFE_INTEGER &&
    plan.enabled !== false &&
    available.has(plan)
  )
    return row;
}

export function stopTarget(...args: Parameters<typeof currentRow>) {
  const row = currentRow(...args);
  if (row && !row.task) return row.plan;
}

export function retireTarget(...args: Parameters<typeof currentRow>) {
  const row = currentRow(...args);
  if (!row?.task || !filled(row.task.id)) return;
  const { plan, task } = row;
  const matches = currentWorkTasks(plan).filter((work) => work.id === task.id);
  if (matches.length === 1 && matches[0] === task) return { plan, task, action: "retireWorkTask" as const };
}

export function stopScope(plan: Plan, impact: StopImpact, change: PlanChange = { action: "stopDispatch" }) {
  if (!impact || !sameValue(impact.plan, plan) || !positive(plan.version) || plan.enabled === false) return;
  const work = plan.workTasks ?? [];
  if (change.action === "retireWorkTask") {
    const id = change.task.id;
    if (
      !filled(id) ||
      impact.workTaskId !== id ||
      plan.retiredWorkTaskIds?.includes(id) ||
      !sameValue(
        work.filter((row) => row.id === id),
        [change.task],
      )
    )
      return;
  } else if (impact.workTaskId !== undefined) return;
  if (
    !validFrozenItems(plan.items) ||
    !work.every((task) => validFrozenItems(task.items)) ||
    impact.workTaskCount !== 1 + work.length ||
    impact.itemCount !== plan.items.length + work.reduce((n, task) => n + task.items.length, 0)
  )
    return;
  const { counts, pending, inProgressCount, impactSnapshot } = impact;
  const orders =
    counts &&
    inProgressCount !== null &&
    [counts.issued, counts.effective, counts.withdrawn, counts.executed, inProgressCount].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    counts.effective + counts.withdrawn === counts.issued &&
    inProgressCount <= counts.effective &&
    counts.executed <= counts.issued
      ? { ...counts, inProgressCount }
      : undefined;
  const requests =
    Array.isArray(pending) &&
    pending.length === impact.pendingCount &&
    pending.every(
      (row: PendingReference | null) =>
        row !== null &&
        filled(row.id) &&
        positive(row.version) &&
        positive(row.planVersion) &&
        row.planVersion <= impact.plan.version &&
        (change.action === "stopDispatch" ||
          (row.startDate !== undefined &&
            row.endDate !== undefined &&
            validSchedule({ startDate: row.startDate, endDate: row.endDate }))),
    ) &&
    new Set(pending.map((row) => row.id)).size === pending.length
      ? pending
      : undefined;
  const snapshot = orders && requests && isSnapshot(impactSnapshot) ? impactSnapshot : undefined;
  return { orders, requests, snapshot };
}

// 只核对服务端回执。退出一项不改主任务、可派范围、其他任务的内容和次序。
export function matchesPlanChange(plan: VersionedPlan, change: PlanChange, saved: Plan) {
  const version = plan.version + 1;
  if (change.action === "stopDispatch") return sameValue(saved, { ...plan, version, enabled: false });
  return sameValue(saved, {
    ...plan,
    version,
    workTasks: plan.workTasks?.filter((row) => row.id !== change.task.id),
    retiredWorkTaskIds: [...(plan.retiredWorkTaskIds ?? []), change.task.id],
  });
}

export async function savePlanChange(
  signal: AbortSignal,
  role: Role,
  actorId: string | undefined,
  impact: StopImpact,
  target: PlanChange & { plan: Plan },
  reason: string,
  confirmed: boolean,
) {
  const impactSnapshot = stopScope(target.plan, impact, target)?.snapshot;
  if (role !== "operator" || !impactSnapshot || !confirmed || !filled(reason) || Array.from(reason).length > 1000)
    throw new ApiError("请重新核对本站方案原件、影响范围和原因。", 409);
  const { plan } = impact;
  const { stationId, id, name, version } = plan;
  const path = planPath(stationId, id);
  requireCurrentActor({ stationId, role, actorId }, signal);
  const retiring = target.action === "retireWorkTask";
  const pending = new ApiError(
    `${retiring ? "退出编排" : "停止新派"}结果尚未核实，请刷新后按原号查看方案版本和关联工单，勿重复提交。`,
    409,
  );
  const saved = await jsonRequest<Plan>(role, path, signal, {
    method: "PUT",
    body: {
      action: target.action,
      confirmed,
      stationId,
      id,
      name,
      version,
      reason,
      impactSnapshot,
      ...(retiring && { workTaskId: target.task.id }),
    },
  }).catch((error: unknown) => {
    signal.throwIfAborted();
    if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
    throw pending;
  });

  // 写后只回查。退出还要独立核对退出前的完整原版及原任务执行项。
  if (!matchesPlanChange(plan, target, saved)) throw pending;
  try {
    const [current, history, overview, orders, original] = await Promise.all([
      jsonRequest<Plan>(role, `${path}?version=current`, signal),
      jsonRequest<PlanRevision[]>(role, `${path}/history`, signal),
      jsonRequest<Production>(role, stationPath(stationId, "production"), signal),
      jsonRequest<PlanTasks>(role, `${path}/tasks`, signal),
      retiring ? jsonRequest<Plan>(role, `${path}?version=${version}`, signal) : undefined,
    ]);
    const previous = history.at(-2);
    const latest = history.at(-1);
    if (
      sameValue(current, saved) &&
      (!retiring || sameValue(original, plan)) &&
      previous?.version === version &&
      sameValue(previous.plan, plan) &&
      latest?.version === version + 1 &&
      latest.role === role &&
      latest.reason === reason &&
      validHistoryTime(latest.at) &&
      sameValue(latest.plan, saved) &&
      overview.stationId === stationId &&
      sameValue(
        overview.plans.filter((row) => row.id === id),
        [saved],
      ) &&
      Array.isArray(overview.availablePlanIds) &&
      overview.availablePlanIds.includes(id) === retiring &&
      orders.stationId === stationId &&
      orders.planId === id &&
      sameValue(planWorkRows(saved, orders.tasks, orders.counts).counts, impact.counts) &&
      orders.tasks.filter((task) => !task.withdrawn && task.status !== "archived").length === impact.inProgressCount
    )
      return latest.version;
  } catch {
    signal.throwIfAborted();
    throw pending;
  }
  throw pending;
}
