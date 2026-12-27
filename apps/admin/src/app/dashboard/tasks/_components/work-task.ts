import { statusNames, type Task } from "@/lib/power";

import type { BusinessView } from "../../_components/workspace/business";
import { type PlannedTask, periodLabel } from "../../plans/plan-dates";
import { completionValues, latestRecord } from "./inspection-record";
import { startYear } from "./plan-period";
import { hasTaskHistory } from "./task-history";

export function workYear(entry: BusinessView | undefined, month: string) {
  return entry === "inspection-create" || entry === "inspection-maintain" ? month.slice(0, 4) : "";
}

export function taskYear(task: PlannedTask) {
  return task.workYear ?? startYear(task);
}

function occurrenceLabel({ occurrence }: Task) {
  return occurrence && Number.isSafeInteger(occurrence) && occurrence > 0 ? `第${occurrence}次` : "";
}

export function workTag(task: Task) {
  return [task.workYear && `${task.workYear}年度`, occurrenceLabel(task)].filter(Boolean).join(" · ");
}

export function taskCaption(task: Task) {
  return [task.title, workTag(task)].filter(Boolean).join(" · ");
}

export function workTitle(task: PlannedTask) {
  const { plannedDate: start, plannedEndDate: end } = task;
  const suffix = occurrenceLabel(task);
  if (!start) return task.title + suffix;
  const wholeMonth =
    start.endsWith("-01") &&
    end?.slice(0, 7) === start.slice(0, 7) &&
    Number(end.slice(8)) === new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0)).getUTCDate();
  const period = wholeMonth ? `${start.slice(0, 4)}年${Number(start.slice(5, 7))}月` : periodLabel(start, end);
  return `${task.title}【${period}】${suffix}`;
}

export function matchesWorkTask(task: PlannedTask, keyword: string) {
  return [workTitle(task), task.workYear, `#${task.id}`, task.planId, task.plannedDate, task.plannedEndDate].some(
    (value) => value?.toLowerCase().includes(keyword),
  );
}

export function workStatus(task: Task) {
  const name = statusNames[task.status];
  if (!hasTaskHistory(task)) return name;
  if (task.status === "archived") return `审核通过 · ${name}`;
  const record = latestRecord(task);
  if (task.status === "submitted") {
    if ([...completionValues(record).values()].includes(false)) return `有对象未完成 · ${name}`;
    if (record?.start && record.end) return `执行完毕 · ${name}`;
  }
  return name;
}
