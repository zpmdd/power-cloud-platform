import { hasTaskFlow, type Item, type Plan, type ProductionTask } from "./production";
import { photoIssue } from "./production-photos";
import { taskItemIssue, validFrozenItems } from "./task-items";

export type PlanWorkRow = {
  key: string;
  title: string;
  category: string;
  cycle: string;
  months: string;
  planVersion?: number | null;
  workTaskId?: string;
  items: Item[];
  itemIssue?: string;
  photoIssue?: string;
  order?: { id: string; version: number; currentMonth?: string; missingHistory: boolean };
};

function categoryName(value: string | null | undefined) {
  return typeof value === "string" && value.trim() ? value : "未记录";
}

function allowedMonths(months: number[]) {
  if (!months.length) return "未记录";
  return months.length === 12 ? "每月" : `${months.join("、")} 月`;
}

function monthOf(date?: string) {
  return date && /^[1-9]\d{3}-(0[1-9]|1[0-2])-\d{2}$/.test(date) ? date.slice(0, 7) : "未记录";
}

function issuedRow(task: ProductionTask): PlanWorkRow {
  // 工单上的日期会随调期更新，首次调期前的开始日才对应下达时的计划月。
  const history = hasTaskFlow(task) ? task.history : undefined;
  const change = history?.find((event) => event.action === "reschedule");
  const current = monthOf(task.startDate);
  // V1 的计划日期尚未调过期，不把计划日期当作实际下达时间。
  let original = "未记录";
  if (change) original = monthOf(change.before.startDate);
  else if (task.version === 1 || history) original = current;
  return {
    key: `order:${task.id}`,
    title: task.title || "任务标题未记录",
    category: categoryName(task.category),
    cycle: task.cycle || "周期未记录",
    months: original,
    planVersion: task.planVersion,
    workTaskId: task.workTaskId,
    items: validFrozenItems(task.items) ? task.items : [],
    itemIssue: taskItemIssue(task),
    photoIssue: photoIssue(task),
    order: {
      id: task.id,
      version: task.version,
      currentMonth: original === current ? undefined : current,
      missingHistory: !history,
    },
  };
}

export function planWorkRows(plan: Plan, tasks: ProductionTask[]) {
  const rows: PlanWorkRow[] = [plan, ...(plan.workTasks ?? [])].map((work) => {
    const valid = validFrozenItems(work.items);
    return {
      key: work === plan ? `template:${plan.id}` : `work:${work.id}`,
      workTaskId: work === plan ? undefined : work.id,
      title: work.title,
      category: categoryName(work.category),
      cycle: work.cycle,
      months: allowedMonths(work.months),
      planVersion: plan.version,
      items: valid ? work.items : [],
      itemIssue: valid ? undefined : "模板执行项有误",
    };
  });
  const orders = new Map<string, ProductionTask | null>();
  let incomplete = false;
  for (const task of tasks) {
    if (task.planId !== plan.id || task.stationId !== plan.stationId) continue;
    if (!task.id || task.id.startsWith("preview-") || !Number.isSafeInteger(task.version) || task.version < 1) {
      incomplete = true;
      continue;
    }
    if (orders.has(task.id)) {
      incomplete = true;
      orders.set(task.id, null);
    } else {
      orders.set(task.id, task);
    }
  }
  for (const task of orders.values()) {
    if (task) rows.push(issuedRow(task));
  }
  return { rows, incomplete };
}

export function searchPlanWork(rows: PlanWorkRow[], query: string) {
  const keyword = query.trim().toLowerCase();
  if (!keyword) return rows;
  return rows.filter(
    (row) =>
      row.title.toLowerCase().includes(keyword) ||
      row.order?.id.toLowerCase().includes(keyword) ||
      row.items.some((item) => item.label.toLowerCase().includes(keyword)),
  );
}
