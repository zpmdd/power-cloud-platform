import { ApiError, errorMessage, isSnapshot, jsonRequest } from "@/lib/api";
import type { Station } from "@/lib/power";

import { filled, sameSnapshot, validItem } from "./approval-history";
import {
  type DispatchItem,
  hasTaskFlow,
  type Plan,
  type ProductionTask,
  type Schedule,
  scheduleError,
  taskPath,
  validSchedule,
} from "./production";

export const crossPath = "/production/dispatch";
export const stationLimit = 20;
type VersionedPlan = Plan & { version: number; description: string };
export type DispatchSite = {
  stationId: string;
  name: string;
  projectId: string;
  project: string;
  plans: VersionedPlan[];
};
export type Project = { id: string; name: string; sites: DispatchSite[] };
export type Choice = Schedule & { planId: string };
export type Choices = Map<string, Choice>;
type Entry = { site: DispatchSite; plan: VersionedPlan; item: DispatchItem & { stationId: string } };
export type Batch = { projectId: string; entries: Entry[] };
export type Preview = Batch & { snapshot: string };
export type Attempt = Preview & { requestId: string };
type Reply = { projectId: string; preview: boolean; snapshot: string; requestId?: string; tasks: ProductionTask[] };

function validPlan(plan: VersionedPlan | null, stationId: string) {
  return (
    plan?.stationId === stationId &&
    filled(plan.id) &&
    Number.isSafeInteger(plan.version) &&
    plan.version > 0 &&
    [plan.name, plan.title, plan.category, plan.cycle].every(filled) &&
    typeof plan.description === "string" &&
    Array.isArray(plan.months) &&
    plan.months.length > 0 &&
    plan.months.every((m) => Number.isInteger(m) && m >= 1 && m <= 12) &&
    Array.isArray(plan.items) &&
    plan.items.length > 0 &&
    plan.items.every(validItem) &&
    new Set(plan.items.map((item) => item.id)).size === plan.items.length
  );
}

// 目录只能缩小当前身份的启用站范围。项目部名称相同仍按编号分开。
export function dispatchProjects(sites: DispatchSite[] | undefined, stations: Station[]) {
  if (!Array.isArray(sites)) return;
  const scope = new Map(stations.map((s) => [s.id, s.name]));
  const projects = new Map<string, Project>();
  const seen = new Set<string>();
  for (const site of sites) {
    if (
      !site ||
      ![site.stationId, site.name, site.projectId, site.project].every(filled) ||
      seen.has(site.stationId) ||
      scope.get(site.stationId) !== site.name ||
      !Array.isArray(site.plans) ||
      !site.plans.every((plan) => validPlan(plan, site.stationId)) ||
      new Set(site.plans.map((plan) => plan.id)).size !== site.plans.length
    )
      return;
    seen.add(site.stationId);
    const project = projects.get(site.projectId) ?? {
      id: site.projectId,
      name: site.project,
      sites: [] as DispatchSite[],
    };
    if (project.name !== site.project) return;
    project.sites.push(site);
    projects.set(project.id, project);
  }
  return Array.from(projects.values());
}

export function prepareBatch(project: Project, choices: Choices): Batch | undefined {
  if (!choices.size || choices.size > stationLimit) return;
  const entries: Entry[] = [];
  for (const site of project.sites) {
    const dates = choices.get(site.stationId);
    if (!dates) continue;
    const plan = site.plans.find((p) => p.id === dates.planId);
    if (site.projectId !== project.id || !plan || !validSchedule(dates) || scheduleError(dates, plan.months)) return;
    const { startDate, endDate } = dates;
    const item = { stationId: site.stationId, planId: plan.id, planVersion: plan.version, startDate, endDate };
    entries.push({ site, plan, item });
  }
  if (entries.length !== choices.size) return;
  return { projectId: project.id, entries };
}

function matchesPlan(task: ProductionTask, { item, site, plan }: Entry, dates: Schedule) {
  return (
    task.stationId === item.stationId &&
    task.approvalRequestId == null &&
    task.planVersion === plan.version &&
    sameSnapshot(
      { ...task, startDate: dates.startDate, endDate: dates.endDate, planVersion: task.planVersion },
      { ...plan, ...item, planName: plan.name, project: site.project },
    )
  );
}

function assigned(task: ProductionTask) {
  if (!hasTaskFlow(task)) return false;
  const first = task.history[0];
  return (
    first.action === "assign" &&
    first.role === "operator" &&
    // 只查首次下达的事件，不把后续提交的附图缺失误当成派发失败。
    Object.keys(first).every((key) =>
      ["action", "role", "at", "note", "project", "planVersion", "description"].includes(key),
    ) &&
    first.note === task.planName &&
    first.project === task.project &&
    first.planVersion === task.planVersion &&
    first.description === task.description
  );
}

function validTask(task: ProductionTask, entry: Entry, index: number, preview: boolean) {
  if (
    !task ||
    !matchesPlan(task, entry, task) ||
    task.status !== "assigned" ||
    task.result !== "" ||
    "photos" in task ||
    "photosUnavailable" in task ||
    !task.itemResults ||
    typeof task.itemResults !== "object" ||
    Array.isArray(task.itemResults) ||
    Object.keys(task.itemResults).length ||
    !Array.isArray(task.history)
  )
    return false;
  if (preview) return task.id === `preview-${index + 1}` && task.version === 0 && !task.history.length;
  return typeof task.id === "string" && /^prod-[0-9a-f]{32}$/.test(task.id) && task.version === 1 && assigned(task);
}

export function matchesReply(batch: Batch | Attempt, reply: Reply | null) {
  if (!reply || reply.projectId !== batch.projectId || !isSnapshot(reply.snapshot)) return false;
  if ("requestId" in batch) {
    if (reply.preview !== false || reply.snapshot !== batch.snapshot || reply.requestId !== batch.requestId)
      return false;
  } else if (reply.preview !== true || reply.requestId !== undefined) return false;
  const { tasks } = reply;
  return (
    Array.isArray(tasks) &&
    tasks.length === batch.entries.length &&
    tasks.every((task, index) => validTask(task, batch.entries[index], index, reply.preview)) &&
    new Set(tasks.map((task) => task.id)).size === tasks.length
  );
}

function payload(batch: Batch) {
  return { projectId: batch.projectId, items: batch.entries.map((entry) => entry.item) };
}

export async function previewDispatch(batch: Batch, signal: AbortSignal): Promise<Preview> {
  const reply = await jsonRequest<Reply>("operator", crossPath, signal, {
    method: "POST",
    body: { ...payload(batch), preview: true },
  });
  if (!matchesReply(batch, reply)) throw new ApiError("预览与所选站点、方案或日期不符，请刷新核对。", 502);
  return { ...batch, snapshot: reply.snapshot };
}

// 重查得到下达时的原回执。工单可能已改期，核对首次调整前的日期及下达历史。
async function verifyTask(entry: Entry, original: ProductionTask, signal: AbortSignal) {
  const task = await jsonRequest<ProductionTask | null>(
    "operator",
    `${taskPath(entry.site.stationId)}/${original.id}`,
    signal,
  );
  if (task && task.id === original.id && assigned(task) && task.history[0].at === original.history[0].at) {
    const change = task.history.find((event) => event.action === "reschedule");
    if (matchesPlan(task, entry, change?.before ?? task)) return task;
  }
  throw new ApiError(`${entry.site.name} 的工单与下达回执不符。`, 502);
}

export type Outcome =
  | { state: "verified"; tasks: ProductionTask[] }
  | { state: "rejected" | "unknown"; message: string };

export async function resolveDispatch(
  attempt: Attempt,
  action: "confirm" | "lookup" | "retry",
  signal: AbortSignal,
): Promise<Outcome> {
  const { requestId, snapshot } = attempt;
  let reply: Reply;
  try {
    reply =
      action === "lookup"
        ? await jsonRequest<Reply>("operator", `${crossPath}/${encodeURIComponent(requestId)}`, signal)
        : await jsonRequest<Reply>("operator", crossPath, signal, {
            method: "POST",
            body: { ...payload(attempt), preview: false, snapshot, requestId },
          });
  } catch (error) {
    // 只有首次确认的明确拒绝才可返回编辑。查不到回执或重试失败不能推断原请求没有落库。
    const rejected = action === "confirm" && error instanceof ApiError && [400, 403, 404, 409].includes(error.status);
    const message =
      error instanceof DOMException && error.name === "TimeoutError"
        ? "请求超时，请保留本次请求号核对结果。"
        : errorMessage(error);
    return { state: rejected ? "rejected" : "unknown", message };
  }
  if (!matchesReply(attempt, reply)) return { state: "unknown", message: "回执不完整，或与本次请求及预览不符。" };
  try {
    const tasks = await Promise.all(reply.tasks.map((task, i) => verifyTask(attempt.entries[i], task, signal)));
    return { state: "verified", tasks };
  } catch (error) {
    return { state: "unknown", message: `工单核对未完成。${errorMessage(error)}` };
  }
}
