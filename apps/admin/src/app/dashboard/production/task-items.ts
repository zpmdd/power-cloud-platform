import { stripServiceText } from "@/lib/service-text";

import type { Decision, Item, ProductionTask, Results, Schedule } from "./production";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// 历史值按服务保存的原文核对。单文本项的答案可以不同于结果说明。
function storedText(value: unknown) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    Array.from(value).length <= 1000 &&
    stripServiceText(value) === value
  );
}

export function validFrozenItems(items: unknown): items is Item[] {
  if (!Array.isArray(items) || !items.length) return false;
  const keys = new Set<string>();
  for (const item of items) {
    if (
      !record(item) ||
      typeof item.id !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(item.id) ||
      keys.has(item.id) ||
      !storedText(item.label)
    )
      return false;
    keys.add(item.id);
    const fields = Object.keys(item).length;
    if (item.type === "integer") {
      const { min, max } = item;
      if (
        fields !== 5 ||
        typeof min !== "number" ||
        typeof max !== "number" ||
        !Number.isSafeInteger(min) ||
        !Number.isSafeInteger(max) ||
        min < 0 ||
        min > max
      )
        return false;
    } else if (item.type === "choice") {
      const { options } = item;
      if (
        fields !== 4 ||
        !Array.isArray(options) ||
        !options.length ||
        !options.every(storedText) ||
        new Set(options).size !== options.length
      )
        return false;
    } else if (item.type !== "text" || fields !== 3) return false;
  }
  return true;
}

function validAnswers(items: Item[], values: unknown): values is Results {
  if (!record(values) || Object.keys(values).length !== items.length) return false;
  return items.every((item) => {
    if (!Object.hasOwn(values, item.id)) return false;
    const value = values[item.id];
    if (item.type === "integer")
      return typeof value === "number" && Number.isSafeInteger(value) && value >= item.min && value <= item.max;
    if (item.type === "choice") return typeof value === "string" && item.options.includes(value);
    return storedText(value);
  });
}

export function validSubmission(items: Item[], values: unknown, note: unknown) {
  return validFrozenItems(items) && storedText(note) && validAnswers(items, values);
}

type Values = Partial<Pick<ProductionTask, "items" | "result" | "itemResults" | "itemsIncomplete">> & {
  history?: (ProductionTask["history"][number] | null)[] | null;
};

export function taskItemIssue(task: Values) {
  const { items, history, itemResults, result } = task;
  if (!validFrozenItems(items)) return "下达时的执行项缺失或格式有误";
  if (task.itemsIncomplete) return "执行项或填报结果未通过服务核对";
  // 流转缺失单列，不能由当前值推测历史。
  if (!Array.isArray(history) || !history.length) return;
  let latest: { note: string; values: Results } | undefined;
  for (const [index, event] of history.entries()) {
    if (!event) return;
    if (event.action === "submit") {
      if (!storedText(event.note) || !validAnswers(items, event.itemResults))
        return `V${index + 1} 的说明或执行项答案有误`;
      latest = { note: event.note, values: event.itemResults };
    } else if (Object.hasOwn(event, "itemResults")) return `V${index + 1} 非提交记录含执行项答案`;
  }
  if (!latest) {
    if (result !== "" || !record(itemResults) || Object.keys(itemResults).length) return "未提交的工单含异常结果";
  } else if (!validAnswers(items, itemResults) || result !== latest.note || !sameValue(itemResults, latest.values)) {
    return "当前答案或说明与末次提交不一致";
  }
}

// 字段次序不影响 JSON 对象；执行项、单选选项、提交及照片数组必须同序。
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a))
    return Array.isArray(b) && a.length === b.length && a.every((value, i) => sameValue(value, b[i]));
  return (
    record(a) &&
    record(b) &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  );
}

export type TaskChange = Decision | { action: "reschedule"; dates: Schedule; note: string };
const frozenFields = [
  "stationId",
  "id",
  "planId",
  "planVersion",
  "workTaskId",
  "approvalRequestId",
  "planName",
  "title",
  "category",
  "cycle",
  "description",
  "project",
] as const;

// 只用操作前的工单快照。此时当前方案可能已经改版。
export function retainsTask(before: ProductionTask, after: ProductionTask, change?: TaskChange | TaskChange["action"]) {
  const action = typeof change === "string" ? change : change?.action;
  if (
    !frozenFields.every((key) => before[key] === after[key]) ||
    !sameValue(before.items, after.items) ||
    !before.history.every((event, i) => sameValue(event, after.history[i]))
  )
    return false;
  if (action !== "submit" && (!sameValue(before.itemResults, after.itemResults) || before.result !== after.result))
    return false;
  if (action !== "reschedule" && (before.startDate !== after.startDate || before.endDate !== after.endDate))
    return false;
  if (!change)
    return (
      before.version === after.version && before.status === after.status && before.taskRevision === after.taskRevision
    );
  if (
    before.taskRevision !== undefined &&
    (after.taskRevision === before.taskRevision || (after.taskRevision === undefined && action !== "archive"))
  )
    return false;
  const last = after.history.at(-1);
  if (!last || last.action !== action) return false;
  if (
    last.action === "reschedule" &&
    (last.before.startDate !== before.startDate || last.before.endDate !== before.endDate)
  )
    return false;
  if (typeof change === "string") return true;
  if (last.note !== stripServiceText(change.note.trim())) return false;
  if (change.action === "submit") return sameValue(change.itemResults, after.itemResults);
  if (change.action === "reschedule")
    return after.startDate === change.dates.startDate && after.endDate === change.dates.endDate;
  return true;
}
