import { jsonRequest, stationPath } from "@/lib/api";
import type { Role, TaskAction, TaskStatus } from "@/lib/power";

export type Item = { id: string; label: string } & (
  | { type: "text" }
  | { type: "integer"; min: number; max: number }
  | { type: "choice"; options: string[] }
);

type Work = { id: string; stationId: string; title: string; category: string; cycle: string; items: Item[] };
export type Plan = Work & { name: string; months: number[] };
export type Results = Record<string, string | number>;

export type ProductionTask = Work & {
  planId: string;
  planName: string;
  startDate: string;
  endDate: string;
  status: TaskStatus;
  result: string;
  itemResults: Results;
  version: number;
  history: { action: "assign" | TaskAction; role: Role; at: string; note: string; itemResults?: Results }[];
};

export type Production = { stationId: string; plans: Plan[]; tasks: ProductionTask[] };

export function taskPath(stationId: string) {
  return stationPath(stationId, "production/tasks");
}

export function datesFor(month: string) {
  const [year, index] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { startDate: `${month}-01`, endDate: `${month}-${last}` };
}

export function assignTask(signal: AbortSignal, role: Role, plan: Plan, startDate: string, endDate: string) {
  return jsonRequest<ProductionTask>(role, taskPath(plan.stationId), signal, {
    method: "POST",
    body: { planId: plan.id, startDate, endDate },
  });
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

export type Decision =
  | { action: "submit"; note: string; itemResults: Results }
  | { action: "return" | "archive"; note: string };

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
