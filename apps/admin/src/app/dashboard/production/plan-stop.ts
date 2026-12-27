import { ApiError, isSnapshot, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { filled } from "./approval-history";
import type { DirectoryRow } from "./plan-directory";
import { type PlanCounts, type PlanTasks, planWorkRows } from "./plan-work-items-data";
import { type Plan, type PlanRevision, type Production, planPath, validHistoryTime } from "./production";
import { sameValue, validFrozenItems } from "./task-items";

type VersionedPlan = Plan & { version: number };
type PendingReference = { id: string; version: number; planVersion: number };
export type StopImpact = {
  plan: VersionedPlan;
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
export function stopTarget(
  selection: string[] | DirectoryRow,
  page: DirectoryRow[],
  stationId: string,
  available: ReadonlySet<Plan>,
) {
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
    return plan;
}

export function stopScope(plan: Plan, impact: StopImpact) {
  if (!impact || !sameValue(impact.plan, plan) || !positive(plan.version) || plan.enabled === false) return;
  const work = plan.workTasks ?? [];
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
        row.planVersion <= impact.plan.version,
    ) &&
    new Set(pending.map((row) => row.id)).size === pending.length
      ? pending
      : undefined;
  const snapshot = orders && requests && isSnapshot(impactSnapshot) ? impactSnapshot : undefined;
  return { orders, requests, snapshot };
}

export async function stopDispatch(
  signal: AbortSignal,
  role: Role,
  actorId: string | undefined,
  impact: StopImpact,
  { selected, reason, confirmed }: { selected: Plan; reason: string; confirmed: boolean },
) {
  const impactSnapshot = stopScope(selected, impact)?.snapshot;
  if (role !== "operator" || !impactSnapshot || !confirmed || !filled(reason) || Array.from(reason).length > 1000)
    throw new ApiError("请重新核对本站方案原件、影响范围和停止原因。", 409);
  const { plan } = impact;
  const { stationId, id, name, version } = plan;
  const path = planPath(stationId, id);
  requireCurrentActor({ stationId, role, actorId }, signal);
  const pending = new ApiError("停止新派结果尚未核实，请刷新后按原号查看方案版本和关联工单，勿重复提交。", 409);
  const saved = await jsonRequest<Plan>(role, path, signal, {
    method: "PUT",
    body: { action: "stopDispatch", confirmed, stationId, id, name, version, reason, impactSnapshot },
  }).catch((error: unknown) => {
    signal.throwIfAborted();
    if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
    throw pending;
  });

  // 写后只回查，不用目录中缺少候选代替原号、原版及停止原因的核对。
  if (!sameValue(saved, { ...plan, version: version + 1, enabled: false })) throw pending;
  try {
    const [current, history, overview, orders] = await Promise.all([
      jsonRequest<Plan>(role, `${path}?version=current`, signal),
      jsonRequest<PlanRevision[]>(role, `${path}/history`, signal),
      jsonRequest<Production>(role, stationPath(stationId, "production"), signal),
      jsonRequest<PlanTasks>(role, `${path}/tasks`, signal),
    ]);
    const previous = history.at(-2);
    const latest = history.at(-1);
    if (
      sameValue(current, saved) &&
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
      !overview.availablePlanIds.includes(id) &&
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
