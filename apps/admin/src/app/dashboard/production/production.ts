import { ApiError, isSnapshot, jsonRequest, stationPath } from "@/lib/api";
import { allowedActions, type Role, statusNames, type TaskAction, type TaskStatus } from "@/lib/power";
import { stripServiceText } from "@/lib/service-text";

import { type ProductionPhoto, photoIssue, withVerifiedPhotos } from "./production-photos";
import { taskItemIssue } from "./task-items";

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
export type WorkTask = Pick<Work, "id" | "title" | "category" | "cycle" | "items"> & { months: number[] };
export type Plan = Work & {
  name: string;
  months: number[];
  version?: number;
  workTasks?: WorkTask[];
  enabled?: boolean;
  retiredWorkTaskIds?: string[];
};
export type PlanFields = Omit<Plan, "id" | "stationId" | "version" | "workTasks" | "enabled" | "retiredWorkTaskIds">;
export type PlanRevision = { version: number; role: Role | null; at: string | null; reason: string; plan: Plan };
export type Schedule = { startDate: string; endDate: string };
export type DispatchItem = Schedule & { planId: string; planVersion: number };
export type IndividualWork = Pick<Plan, "title" | "category" | "cycle"> & {
  year: string;
  remark: string;
  extraItems: Item[];
};
export type Results = Record<string, string | number>;

export type ProductionTask = Work &
  Schedule & {
    project?: string;
    workYear?: string;
    workTaskId?: string;
    dispatchRemark?: string;
    planId: string;
    planName: string;
    planVersion?: number | null;
    approvalRequestId?: string | null;
    status: TaskStatus;
    result: string;
    itemResults: Results;
    version: number;
    taskRevision?: string;
    readOnly?: boolean;
    withdrawn?: boolean;
    withdrawalUnverified?: boolean;
    originalSchedule?: Schedule;
    photosUnavailable?: boolean;
    itemsIncomplete?: boolean;
    history: ({
      role: Role;
      at: string;
      note: string;
      photos?: ProductionPhoto[];
    } & (
      | {
          action: "assign" | TaskAction;
          itemResults?: Results;
          approvalRequestId?: string;
          planVersion?: number;
          project?: string;
          description?: string;
        }
      | { action: "reschedule"; before: Schedule; after: Schedule }
      | { action: "withdraw"; before: Schedule }
    ))[];
  };

export type Production = {
  stationId: string;
  plans: Plan[];
  availablePlanIds?: string[];
  plansSnapshot?: string | null;
  tasks: ProductionTask[];
  newPlanApproval?: boolean;
  workTaskSupport?: boolean;
  batchApproval?: boolean;
};
export const emptyPlanFilters = { query: "", category: "" };
export type PlanFilters = typeof emptyPlanFilters;

const afterAction: Record<TaskAction, TaskStatus> = { submit: "submitted", return: "returned", archive: "archived" };
type HistorySource = Schedule &
  Partial<Pick<ProductionTask, "items" | "itemResults" | "result" | "itemsIncomplete">> &
  Pick<
    ProductionTask,
    | "status"
    | "version"
    | "photosUnavailable"
    | "taskRevision"
    | "readOnly"
    | "withdrawn"
    | "withdrawalUnverified"
    | "originalSchedule"
  > & {
    history?: (ProductionTask["history"][number] | null)[] | null;
  };

function validDay(day: unknown) {
  if (typeof day !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

export function validHistoryTime(value: unknown) {
  return (
    typeof value === "string" && value.length > 10 && validDay(value.slice(0, 10)) && Number.isFinite(Date.parse(value))
  );
}

export function validSchedule(dates?: Schedule | null) {
  return !!dates && validDay(dates.startDate) && validDay(dates.endDate) && dates.startDate <= dates.endDate;
}

function sameSchedule(a: Schedule, b: Schedule) {
  return a.startDate === b.startDate && a.endDate === b.endDate;
}

// 撤派沿用原四态。留存标记和末项必须相互印证，不能仅凭 assigned 判断还能办理。
function retained(task: HistorySource) {
  return (
    task.readOnly ||
    task.withdrawn ||
    task.withdrawalUnverified ||
    !!task.originalSchedule ||
    (Array.isArray(task.history) && task.history.some((event) => event?.action === "withdraw"))
  );
}

// 与服务端一致，每版恰有一次流转。旧单无需项目部、方案版本或预审编号。
export function hasTaskFlow(task: HistorySource) {
  const { history } = task;
  if (!Array.isArray(history) || !history.length || history.length !== task.version) return false;
  const kept = retained(task);
  if (
    kept &&
    (task.withdrawn !== true ||
      task.readOnly !== true ||
      task.withdrawalUnverified ||
      task.taskRevision !== undefined ||
      !validSchedule(task.originalSchedule) ||
      history.at(-1)?.action !== "withdraw")
  )
    return false;
  let state: TaskStatus | undefined;
  let schedule = task.originalSchedule;
  for (const [index, event] of history.entries()) {
    if (!event || !validHistoryTime(event.at)) return false;
    if (kept) {
      if (event.role !== "operator" || typeof event.note !== "string" || !event.note.trim()) return false;
      if (index && Date.parse(event.at) < Date.parse(history[index - 1]?.at ?? "")) return false;
    }
    if (!state) {
      // 预审通过时由审核员下达，直接下达由运行员发起。
      if (event.action !== "assign" || (event.role !== "operator" && event.role !== "reviewer")) return false;
      state = "assigned";
    } else if (event.action === "reschedule") {
      const { before, after } = event;
      if (state !== "assigned" || event.role !== "operator") return false;
      if (!validSchedule(before) || !validSchedule(after) || sameSchedule(before, after)) return false;
      if (schedule && !sameSchedule(before, schedule)) return false;
      schedule = after;
    } else if (event.action === "withdraw") {
      if (index !== task.version - 1 || !validSchedule(event.before) || !sameSchedule(event.before, task)) return false;
    } else {
      if (kept || event.action === "assign" || !allowedActions(event.role, state).includes(event.action)) return false;
      state = afterAction[event.action];
    }
  }
  return state === task.status && (!schedule || sameSchedule(schedule, task));
}

export function revisionIssue(task: HistorySource): string | undefined {
  if (Object.hasOwn(task, "taskRevision") && !isSnapshot(task.taskRevision)) return "工单核对依据无效";
}

export function hasTaskHistory(task: HistorySource) {
  return hasTaskFlow(task) && !taskItemIssue(task) && !photoIssue(task) && !revisionIssue(task);
}

export const productionStatusNames = {
  ...statusNames,
  withdrawn: "已撤派 · 只读",
  withdrawalUnverified: "撤派资料待核 · 只读",
};

export function productionStatus(task: ProductionTask) {
  if (!retained(task)) return task.status;
  if (!hasTaskHistory(task)) return "withdrawalUnverified";
  const first = task.history[0];
  return first.action === "assign" &&
    first.note === task.planName &&
    typeof first.project === "string" &&
    first.project.trim() &&
    first.project === task.project &&
    Number.isSafeInteger(first.planVersion) &&
    first.planVersion === task.planVersion &&
    (task.planVersion ?? 0) > 0 &&
    typeof first.description === "string" &&
    first.description === task.description &&
    !first.approvalRequestId &&
    !task.approvalRequestId
    ? "withdrawn"
    : "withdrawalUnverified";
}

export function taskIssues(task: ProductionTask) {
  if (retained(task)) return productionStatusNames[productionStatus(task)];
  return [
    !hasTaskFlow(task) && "流转资料不完整",
    taskItemIssue(task),
    photoIssue(task)?.replace(/。$/, ""),
    revisionIssue(task),
  ]
    .filter(Boolean)
    .join(" · ");
}

function requireHistory(task: ProductionTask, index?: number) {
  const issue = taskIssues(task);
  const line = index === undefined ? "" : `第 ${index + 1} 项 · `;
  if (issue) throw new ApiError(`${line}工单 ${task.id} · ${issue}，仅可查看，请刷新后核对。`, 409);
}

export const noProject = "未记录";

export function projectName({ project }: { project?: string | null }) {
  return project?.trim() ? project : noProject;
}

export function instruction(item: Item) {
  if (item.type === "integer") return `整数 · ${item.min} 至 ${item.max}`;
  if (item.type === "choice") return `单选 · ${item.options.join(" / ")}`;
  return "文本 · 最多 1,000 字";
}

export function planPath(stationId: string, id?: string) {
  return stationPath(stationId, id ? `production/plans/${encodeURIComponent(id)}` : "production/plans");
}

// 旧目录没有可派号集合。新派只取同次站点目录中可用的当前版，历史与整目录快照仍用原清单。
export function availablePlans({
  stationId,
  plans,
  availablePlanIds,
}: Pick<Production, "stationId" | "plans" | "availablePlanIds">) {
  const ids =
    availablePlanIds === undefined ? undefined : new Set(Array.isArray(availablePlanIds) ? availablePlanIds : []);
  return plans.filter((plan) => plan.stationId === stationId && plan.enabled !== false && (!ids || ids.has(plan.id)));
}

export function currentWorkTasks(plan: Plan) {
  const tasks = plan.workTasks ?? [];
  const retired = plan.retiredWorkTaskIds;
  return retired?.length ? tasks.filter((task) => !retired.includes(task.id)) : tasks;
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

export async function dispatch(
  signal: AbortSignal,
  role: Role,
  stationId: string,
  items: DispatchItem[],
  mode: { preview: true } | { preview: false; requestId: string; project?: string },
) {
  const { tasks } = await jsonRequest<{ tasks: ProductionTask[] }>(
    role,
    stationPath(stationId, "production/dispatch"),
    signal,
    {
      method: "POST",
      body: { items, ...mode },
    },
  );
  if (
    !Array.isArray(tasks) ||
    tasks.length !== items.length ||
    new Set(tasks.map((task) => task.id)).size !== items.length ||
    tasks.some((task, index) => {
      const item = items[index];
      return (
        task.stationId !== stationId ||
        task.planId !== item.planId ||
        task.planVersion !== item.planVersion ||
        task.startDate !== item.startDate ||
        task.endDate !== item.endDate ||
        task.project !== tasks[0].project ||
        (!mode.preview && mode.project !== undefined && task.project !== mode.project)
      );
    })
  ) {
    throw new ApiError(
      mode.preview ? "预览与所选电站或任务不符，请刷新后核对。" : "下达回执与预览不符，请核对本站工单。",
      mode.preview ? 409 : 502,
    );
  }
  return { tasks };
}

export function reschedule(signal: AbortSignal, role: Role, task: ProductionTask, dates: Schedule, reason: string) {
  requireHistory(task);
  return jsonRequest<ProductionTask>(role, `${taskPath(task.stationId)}/${encodeURIComponent(task.id)}`, signal, {
    method: "PUT",
    body: { ...dates, version: task.version, taskRevision: task.taskRevision, reason: reason.trim() },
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
  tasks.forEach(requireHistory);
  const items = tasks.map(({ id, version, taskRevision }) => ({ id, version, taskRevision }));
  return withVerifiedPhotos(signal, role, stationId, tasks, () =>
    jsonRequest<{ tasks: ProductionTask[] }>(role, stationPath(stationId, "production/review"), signal, {
      method: "POST",
      body: { items, action: review.action, note: review.note.trim() },
    }),
  );
}

export async function assignTask(
  signal: AbortSignal,
  role: Role,
  plan: Plan,
  dates: Schedule,
  requestId: string,
  individual?: { project: string; work: IndividualWork; workTaskId?: string },
) {
  const task = await jsonRequest<ProductionTask>(role, taskPath(plan.stationId), signal, {
    method: "POST",
    body: {
      planId: plan.id,
      startDate: dates.startDate,
      endDate: dates.endDate,
      ...(plan.version !== undefined && { planVersion: plan.version, requestId }),
      ...individual,
    },
  });
  if (
    task.stationId !== plan.stationId ||
    task.planId !== plan.id ||
    task.startDate !== dates.startDate ||
    task.endDate !== dates.endDate ||
    (plan.version !== undefined && task.planVersion !== plan.version) ||
    (individual &&
      (task.project !== individual.project ||
        task.workTaskId !== individual.workTaskId ||
        task.workYear !== individual.work.year ||
        task.dispatchRemark !== individual.work.remark ||
        task.title !== individual.work.title ||
        task.cycle !== individual.work.cycle ||
        task.category !== individual.work.category ||
        !Array.isArray(task.items) ||
        task.items.length !== plan.items.length ||
        task.items.some((item, i) => item.id !== plan.items[i].id)))
  ) {
    throw new ApiError("下达回执与所选电站或任务不符，请核对本站工单。", 502);
  }
  return task;
}

export function taskLabel(task: ProductionTask) {
  return `工单 #${task.id.slice(-10)} · ${task.startDate} 至 ${task.endDate} · 项目部 ${projectName(task)}`;
}

export function taskTab(task: ProductionTask) {
  if (retained(task)) return "history";
  if (task.status === "assigned" || task.status === "returned") return "execute";
  if (task.status === "submitted") return "review";
  return "history";
}

export function readItem(item: Item, raw: string) {
  const value = stripServiceText(raw);
  if (!value) return;
  if (item.type === "text") return Array.from(value).length <= 1000 ? value : undefined;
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
type PhotoSubmission = Extract<Decision, { action: "submit" }> & {
  photos: ({ id: string } | { name: string; dataUrl: string })[];
};

export function changeTask(
  signal: AbortSignal,
  role: Role,
  task: ProductionTask,
  decision: Decision | PhotoSubmission,
) {
  requireHistory(task);
  const route = decision.action === "submit" && "photos" in decision ? "submissions" : "actions";
  const path = `${taskPath(task.stationId)}/${encodeURIComponent(task.id)}/${route}`;
  const body = { ...decision, version: task.version, taskRevision: task.taskRevision, note: decision.note.trim() };
  const send = () => jsonRequest<ProductionTask>(role, path, signal, { method: "POST", body });
  return decision.action === "submit" ? send() : withVerifiedPhotos(signal, role, task.stationId, [task], send);
}

export type Criteria = {
  planId: string;
  project: string;
  category: string;
  year: string;
  month: string;
  status: string;
  q: string;
};

export function taskQuery(filters: Criteria, hasProjects: boolean) {
  const query = new URLSearchParams();
  const { year, month } = filters;
  for (const [key, value] of Object.entries(filters)) {
    // 旧服务不识别项目部，当前服务会裁掉首尾空白。这些情况与未记录项在本页按原名匹配。
    if (key === "project" && (!hasProjects || value === noProject || value !== value.trim())) continue;
    if (key !== "month" && value.trim()) query.set(key, value.trim());
  }
  if (year && month) query.set("month", `${year}-${month}`);
  return query.toString();
}
