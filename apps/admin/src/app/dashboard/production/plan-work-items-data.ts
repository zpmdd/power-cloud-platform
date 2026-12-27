import {
  currentWorkTasks,
  hasTaskFlow,
  type Item,
  type Plan,
  type ProductionTask,
  productionStatus,
  revisionIssue,
} from "./production";
import { photoIssue } from "./production-photos";
import { taskItemIssue, validFrozenItems } from "./task-items";

export type PlanCounts = { issued: number; effective: number; withdrawn: number; executed: number };
export type PlanTasks = { stationId: string; planId: string; tasks: ProductionTask[]; counts?: PlanCounts | null };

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
  order?: {
    id: string;
    version: number;
    currentMonth?: string;
    missingHistory: boolean;
    sourceKnown: boolean;
    status: ReturnType<typeof productionStatus>;
    executed?: boolean;
    approvalRequestId?: string | null;
  };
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
  const status = productionStatus(task);
  const itemIssue = taskItemIssue(task);
  const photo = photoIssue(task);
  const first = Array.isArray(task.history) ? task.history[0] : undefined;
  const source = first?.action === "assign" && "workTaskId" in first ? first.workTaskId : undefined;
  const sourceKnown =
    first?.action === "assign" &&
    source === task.workTaskId &&
    (source === undefined || (typeof source === "string" && Boolean(source.trim())));
  const verified =
    history && status !== "withdrawalUnverified" && sourceKnown && !itemIssue && !photo && !revisionIssue(task);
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
    itemIssue,
    photoIssue: photo,
    order: {
      id: task.id,
      version: task.version,
      currentMonth: original === current ? undefined : current,
      missingHistory: !history,
      sourceKnown,
      status,
      executed: verified ? history.some((event) => event.action === "submit") : undefined,
      approvalRequestId: task.approvalRequestId,
    },
  };
}

function totals(rows: PlanWorkRow[]): PlanCounts | undefined {
  const counts = { issued: 0, effective: 0, withdrawn: 0, executed: 0 };
  for (const { order } of rows) {
    if (!order) continue;
    if (order.executed === undefined) return;
    counts.issued++;
    if (order.status === "withdrawn") counts.withdrawn++;
    else counts.effective++;
    if (order.executed) counts.executed++;
  }
  return counts;
}

// 未指定任务时看全方案，编排中的主任务用 null，追加任务用原编号，跨版本不按标题合并。
export function planWorkRows(plan: Plan, tasks: ProductionTask[], counts?: PlanCounts | null, taskId?: string | null) {
  const rows: PlanWorkRow[] = [plan, ...currentWorkTasks(plan)].map((work) => {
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
    if (
      task.planId !== plan.id ||
      task.stationId !== plan.stationId ||
      typeof task.id !== "string" ||
      !task.id.trim() ||
      task.id.startsWith("preview-") ||
      !Number.isSafeInteger(task.version) ||
      task.version < 1
    ) {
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
  const scoped =
    taskId === undefined
      ? rows
      : rows.filter((row) => (!row.order || row.order.sourceKnown) && (row.workTaskId ?? null) === taskId);
  const all = counts && !incomplete ? totals(rows) : undefined;
  const verified =
    counts &&
    all &&
    counts.issued === all.issued &&
    counts.effective === all.effective &&
    counts.withdrawn === all.withdrawn &&
    counts.executed === all.executed;
  return {
    rows: scoped,
    incomplete,
    counts: verified ? all : undefined,
    taskCounts: verified && taskId !== undefined ? totals(scoped) : undefined,
  };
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
