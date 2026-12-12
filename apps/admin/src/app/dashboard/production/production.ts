import { jsonRequest, stationPath } from "@/lib/api";
import type { Role, TaskAction, TaskStatus } from "@/lib/power";

export type Item = { id: string; label: string } & (
  | { type: "text" }
  | { type: "integer"; min: number; max: number }
  | { type: "choice"; options: string[] }
);

type Work = {
  id: string;
  stationId: string;
  title: string;
  category: string;
  cycle: string;
  items: Item[];
  description?: string;
};
export type Plan = Work & { name: string; months: number[]; version?: number };
export type PlanFields = Omit<Plan, "id" | "stationId" | "version">;
export type PlanRevision = { version: number; role: Role | null; at: string | null; reason: string; plan: Plan };
export type Schedule = { startDate: string; endDate: string };
export type DispatchItem = Schedule & { planId: string; planVersion: number };
export type Results = Record<string, string | number>;

export type ProductionTask = Work &
  Schedule & {
    planId: string;
    planName: string;
    planVersion?: number | null;
    approvalRequestId?: string | null;
    status: TaskStatus;
    result: string;
    itemResults: Results;
    version: number;
    history: ({
      role: Role;
      at: string;
      note: string;
    } & (
      | { action: "assign" | TaskAction; itemResults?: Results }
      | { action: "reschedule"; before: Schedule; after: Schedule }
    ))[];
  };

export type Production = { stationId: string; plans: Plan[]; tasks: ProductionTask[] };

export function instruction(item: Item) {
  if (item.type === "integer") return `整数 · ${item.min} 至 ${item.max}`;
  if (item.type === "choice") return `单选 · ${item.options.join(" / ")}`;
  return "文本 · 最多 1,000 字";
}

export function planPath(stationId: string, id?: string) {
  return stationPath(stationId, id ? `production/plans/${encodeURIComponent(id)}` : "production/plans");
}

// Only the station overview includes template versions. Older servers keep the single-task flow.
export function versionedPlans(plans: Plan[]) {
  return plans.every((plan) => plan.version !== undefined);
}

// The station overview includes an empty description even for older templates on updated servers.
export function supportsDescriptions(plans: Plan[]) {
  return !plans.length || plans.some((plan) => typeof plan.description === "string");
}

export function savePlan(
  signal: AbortSignal,
  role: Role,
  stationId: string,
  fields: PlanFields,
  plan?: Plan,
  reason = "",
) {
  return jsonRequest<Plan>(role, planPath(stationId, plan?.id), signal, {
    method: plan ? "PUT" : "POST",
    body: plan ? { ...fields, version: plan.version, reason: reason.trim() } : fields,
  });
}

export function taskPath(stationId: string) {
  return stationPath(stationId, "production/tasks");
}

export function datesFor(month: string) {
  const [year, index] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { startDate: `${month}-01`, endDate: `${month}-${last}` };
}

export function scheduleError({ startDate, endDate }: Schedule, months?: number[]) {
  if (!startDate || !endDate) return "请填写计划起止日期。";
  if (endDate < startDate) return "结束日期不能早于开始日期。";
  if (months && !months.includes(Number(startDate.slice(5, 7)))) {
    return `允许的开始月份为 ${months.join("、")} 月。`;
  }
  return "";
}

export function dispatch(
  signal: AbortSignal,
  role: Role,
  stationId: string,
  items: DispatchItem[],
  mode: { preview: true } | { preview: false; requestId: string },
) {
  return jsonRequest<{ tasks: ProductionTask[] }>(role, stationPath(stationId, "production/dispatch"), signal, {
    method: "POST",
    body: { items, ...mode },
  });
}

export function reschedule(signal: AbortSignal, role: Role, task: ProductionTask, dates: Schedule, reason: string) {
  return jsonRequest<ProductionTask>(role, `${taskPath(task.stationId)}/${encodeURIComponent(task.id)}`, signal, {
    method: "PUT",
    body: { ...dates, version: task.version, reason: reason.trim() },
  });
}

export type Review = { action: "archive" | "return"; note: string };

export function reviewTasks(
  signal: AbortSignal,
  role: Role,
  stationId: string,
  tasks: ProductionTask[],
  review: Review,
) {
  const items = tasks.map(({ id, version }) => ({ id, version }));
  return jsonRequest<{ tasks: ProductionTask[] }>(role, stationPath(stationId, "production/review"), signal, {
    method: "POST",
    body: { items, action: review.action, note: review.note.trim() },
  });
}

export function assignTask(signal: AbortSignal, role: Role, plan: Plan, dates: Schedule, requestId: string) {
  return jsonRequest<ProductionTask>(role, taskPath(plan.stationId), signal, {
    method: "POST",
    body: {
      planId: plan.id,
      startDate: dates.startDate,
      endDate: dates.endDate,
      ...(plan.version !== undefined && { planVersion: plan.version, requestId }),
    },
  });
}

export function taskLabel(task: ProductionTask) {
  return `工单 #${task.id.slice(-10)} · ${task.startDate} 至 ${task.endDate}`;
}

export function taskTab(task: ProductionTask) {
  if (task.status === "assigned" || task.status === "returned") return "execute";
  if (task.status === "submitted") return "review";
  return "history";
}

export function readItem(item: Item, raw: string) {
  const value = raw.trim();
  if (!value) return;
  if (item.type === "text") return value.length <= 1000 ? value : undefined;
  if (item.type === "choice") return item.options.includes(value) ? value : undefined;
  const number = Number(value);
  if (/^\d+$/.test(value) && Number.isSafeInteger(number) && number >= item.min && number <= item.max) return number;
}

export function collectResults(items: Item[], input: Record<string, string>) {
  if (!items.length) return;
  const results: Results = {};
  for (const item of items) {
    const value = readItem(item, input[item.id] ?? "");
    if (value === undefined) return;
    results[item.id] = value;
  }
  return results;
}

export type Decision = { action: "submit"; note: string; itemResults: Results } | Review;

export function changeTask(signal: AbortSignal, role: Role, task: ProductionTask, decision: Decision) {
  const path = `${taskPath(task.stationId)}/${encodeURIComponent(task.id)}/actions`;
  const body = { ...decision, version: task.version, note: decision.note.trim() };
  return jsonRequest<ProductionTask>(role, path, signal, { method: "POST", body });
}

export type Criteria = { planId: string; category: string; year: string; month: string; status: string; q: string };

export function taskQuery(filters: Criteria) {
  const query = new URLSearchParams();
  const { year, month } = filters;
  for (const [key, value] of Object.entries(filters)) {
    if (key !== "month" && value.trim()) query.set(key, value.trim());
  }
  if (year && month) query.set("month", `${year}-${month}`);
  return query.toString();
}
