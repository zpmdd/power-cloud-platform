import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Plan, Role, Station, Task } from "@/lib/power";

import type { Configuration, Reference, Revision, Standard } from "../standards/shared";
import type { DispatchCounts } from "./dispatch-counts";
import { dateProblem, type PlannedTask } from "./plan-dates";

type SitePlan = Configuration & { stationId: string };
type Counts = DispatchCounts & { executedCount: number };
type OldPlan = Plan & { stationId?: string; enabled?: boolean; workPlan?: string; removed?: boolean };
export type PlanRow =
  | (SitePlan & Counts)
  | (OldPlan & {
      stationId: string;
      legacy: true;
      effectiveCount: number;
      archivedCount: number;
      executedCount: number | null;
    });
export type Details = SitePlan & { standards: (Standard & { stationId: string })[] };
export type RemovedPlan = SitePlan & Revision & Counts & { removed: true };
type Listing<T = SitePlan & Counts> = { stationId: string; month?: string | null; items: T[] };

// 旧版未记录移出标记。停用仍属现行，不能根据启停位决定目录。
export function currentPlan(plan: Pick<Configuration, "id" | "removed">) {
  return plan.removed === undefined || plan.removed === false;
}

export const detailPath = (stationId: string, id: string) =>
  stationPath(stationId, `standards/plans/${encodeURIComponent(id)}`);

const scopeError = () => new ApiError("方案与当前站点不匹配，请刷新后重试。", 403);
const incomplete = () => new ApiError("巡检方案目录不完整，请刷新核对。", 409);

export function legacyCounts(effective: Pick<Task, "status" | "history" | "historyIncomplete">[]) {
  return {
    effectiveCount: effective.length,
    executedCount: effective.some(
      (task) => task.historyIncomplete || !Array.isArray(task.history) || !task.history.length,
    )
      ? null
      : effective.filter((task) => task.history.some(({ action }) => action === "submit")).length,
    archivedCount: effective.filter((task) => task.status === "archived").length,
  };
}

async function legacyPlans(role: Role, stationId: string, signal: AbortSignal, directory: boolean): Promise<PlanRow[]> {
  const plans = await jsonRequest<OldPlan[]>(role, stationPath(stationId, "plans"), signal);
  if (directory && !Array.isArray(plans)) throw incomplete();
  if (!plans.length) return [];
  const tasks = await jsonRequest<Task[]>(role, stationPath(stationId, "tasks"), signal);
  if (
    plans.some((plan) => plan.stationId && plan.stationId !== stationId) ||
    tasks.some((task) => task.stationId !== stationId)
  )
    throw scopeError();

  return plans.filter(currentPlan).map(({ id, name, enabled, workPlan }) => ({
    legacy: true,
    stationId,
    id,
    name,
    enabled,
    workPlan,
    ...legacyCounts(tasks.filter((task) => task.planId === id)),
  }));
}

export async function loadPlans(
  role: Role,
  stationId: string,
  signal: AbortSignal,
  directory = false,
): Promise<PlanRow[]> {
  let result: Listing;
  try {
    result = await jsonRequest<Listing>(role, stationPath(stationId, "standards/plans"), signal);
  } catch (error) {
    // Only a missing collection indicates a legacy server. Never downgrade a failed detail or write.
    if (error instanceof ApiError && error.status === 404) return legacyPlans(role, stationId, signal, directory);
    throw error;
  }
  if (result.month != null || (directory && !Array.isArray(result.items))) throw incomplete();
  if (result.stationId !== stationId || result.items.some((row) => row.stationId !== stationId)) throw scopeError();
  return result.items.filter(currentPlan);
}

export async function readPlanSite(site: Station, role: Role, signal: AbortSignal) {
  return siteRows(site, await loadPlans(role, site.id, signal, true));
}

export async function readRemovedSite(site: Station, role: Role, signal: AbortSignal) {
  const result = await jsonRequest<Listing<RemovedPlan>>(
    role,
    stationPath(site.id, "standards/plans?removed=true"),
    signal,
  );
  if (result.stationId !== site.id) throw scopeError();
  if (result.month != null || !Array.isArray(result.items)) throw incomplete();
  for (const plan of result.items) {
    if (plan.stationId !== site.id) throw scopeError();
    if (
      plan.removed !== true ||
      plan.version < 1 ||
      typeof plan.reason !== "string" ||
      !plan.reason.trim() ||
      typeof plan.at !== "string" ||
      !Number.isFinite(Date.parse(plan.at))
    )
      throw incomplete();
  }
  return siteRows(site, result.items);
}

// 保留尚未配置的零版方案。按站核对编号，显示名来自工作台站点清单。
function siteRows<T extends PlanRow>(site: Station, plans: T[]) {
  const ids = new Set<string>();
  return plans.map((plan) => {
    const total = "legacy" in plan ? plan.effectiveCount : plan.taskCount;
    if (
      typeof plan.id !== "string" ||
      !plan.id.trim() ||
      ids.has(plan.id) ||
      typeof plan.name !== "string" ||
      !plan.name.trim() ||
      !Number.isSafeInteger(total) ||
      total < 0 ||
      (plan.executedCount === null
        ? !("legacy" in plan)
        : !Number.isSafeInteger(plan.executedCount) || plan.executedCount < 0 || plan.executedCount > total) ||
      (plan.workPlan !== undefined && typeof plan.workPlan !== "string") ||
      (plan.enabled !== undefined && typeof plan.enabled !== "boolean")
    )
      throw incomplete();
    if (
      !("legacy" in plan) &&
      (!Number.isSafeInteger(plan.version) ||
        plan.version < 0 ||
        typeof plan.enabled !== "boolean" ||
        typeof plan.workPlan !== "string" ||
        typeof plan.cycle !== "string" ||
        !plan.cycle.trim() ||
        (plan.description !== undefined && typeof plan.description !== "string") ||
        (plan.plannedExecutionCount != null &&
          (!Number.isSafeInteger(plan.plannedExecutionCount) || plan.plannedExecutionCount < 0)) ||
        !Array.isArray(plan.bindings) ||
        !plan.bindings.every(
          (ref: Reference | null) =>
            typeof ref?.id === "string" && ref.id.trim() && Number.isSafeInteger(ref.version) && ref.version > 0,
        ))
    )
      throw incomplete();
    ids.add(plan.id);
    return { ...plan, stationName: site.name };
  });
}

export function detailProblem(plan: SitePlan, details: Details) {
  if (
    details.stationId !== plan.stationId ||
    details.id !== plan.id ||
    !Array.isArray(details.standards) ||
    details.standards.some((standard) => standard.stationId !== plan.stationId)
  ) {
    return "方案或标准与当前站点不匹配，请刷新。";
  }
  if (!currentPlan(plan) || !currentPlan(details)) return "该方案已移出目录，请刷新后查阅历史。";
  if (details.version !== plan.version || details.enabled !== plan.enabled || details.cycle !== plan.cycle)
    return "方案状态或版本已变化，请刷新后重新核对。";
  if (
    details.standards.length !== plan.bindings.length ||
    plan.bindings.some((ref, index) => {
      const standard = details.standards[index];
      return ref.id !== standard.id || ref.version !== standard.version;
    })
  )
    return "关联标准与方案引用的版本不一致，请刷新。";
  if (details.standards.some((standard) => !Array.isArray(standard.items) || !standard.items.length))
    return "关联标准暂无可执行的巡视项目，请核对标准配置。";
  return null;
}

// 计划数只在查看和维护配置时核对，手动下达仍按原方案版本、状态和引用核对。
export function configurationProblem(plan: SitePlan, details: Details) {
  return (
    detailProblem(plan, details) ??
    ((details.plannedExecutionCount ?? null) === (plan.plannedExecutionCount ?? null)
      ? null
      : "计划执行数与当前方案不一致，请刷新后重新核对。")
  );
}

export function statusRevision({
  id,
  version,
  workPlan,
  cycle,
  plannedExecutionCount,
  bindings,
  enabled,
  description,
}: Configuration) {
  const body = {
    version,
    workPlan,
    cycle,
    bindings,
    enabled: !enabled,
    ...(description && { description }),
    ...(plannedExecutionCount != null && { plannedExecutionCount }),
  };
  return { body, expectedPlan: { ...body, id, version: version + 1 } };
}

export function canAssign(role: Role, plan: PlanRow) {
  if (role !== "operator" || !currentPlan(plan)) return false;
  if ("legacy" in plan) return plan.enabled !== false;
  return plan.enabled === true && plan.version > 0 && plan.bindings.length > 0;
}

export async function createTask(
  role: Role,
  stationId: string,
  plan: PlanRow,
  plannedDate: string,
  signal: AbortSignal,
  plannedEndDate = "",
  fields: Pick<Task, "workYear" | "occurrence"> = {},
) {
  if (plan.stationId !== stationId) throw scopeError();
  if (!canAssign(role, plan)) throw new ApiError("当前角色或方案状态不允许生成任务。", 403);
  const body: Record<string, unknown> = { planId: plan.id };
  if ("legacy" in plan && (plannedDate || plannedEndDate)) throw new ApiError("旧版方案不支持指定计划日期。", 400);
  if ("legacy" in plan && (fields.workYear !== undefined || fields.occurrence !== undefined)) {
    throw new ApiError("旧版方案不支持指定年度和巡检次数。", 400);
  }
  const issue = dateProblem(plannedDate, plannedEndDate);
  if (issue) throw new ApiError(issue, 400);
  if (plannedDate) body.plannedDate = plannedDate;
  if (plannedEndDate && plannedEndDate !== plannedDate) body.plannedEndDate = plannedEndDate;
  if (!("legacy" in plan)) {
    // Older task handlers may ignore planVersion. Check the live configuration again before dispatch.
    const latest = await jsonRequest<Details>(role, detailPath(stationId, plan.id), signal);
    const problem = detailProblem(plan, latest);
    if (problem) throw new ApiError(problem, 409);
    body.planVersion = plan.version;
    if (fields.workYear !== undefined) body.workYear = fields.workYear;
    if (fields.occurrence !== undefined) body.occurrence = fields.occurrence;
  }
  const task = await jsonRequest<PlannedTask>(role, stationPath(stationId, "tasks"), signal, {
    method: "POST",
    body,
  });
  if (!task.id || task.stationId !== stationId || task.planId !== plan.id) {
    throw new ApiError("派单回执与当前站点或方案不符，请刷新后核对巡检任务，避免重复生成。", 409);
  }
  return task;
}
