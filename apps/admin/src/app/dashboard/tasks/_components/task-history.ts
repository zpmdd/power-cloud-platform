import { isSnapshot } from "@/lib/api";
import {
  type Answer,
  allowedActions,
  type InspectionItem,
  type InspectionPeriod,
  type InspectionReading,
  type Task,
  type TaskAction,
  type TaskStatus,
} from "@/lib/power";

import { dateProblem } from "../../plans/plan-dates";
import { checkItems } from "./answers";
import { taskPhotosConsistent } from "./photo-checks";
import { samePeriod } from "./plan-period";

const afterAction: Record<TaskAction, TaskStatus> = {
  submit: "submitted",
  return: "returned",
  archive: "archived",
};

type HistorySource = Pick<
  InspectionReading,
  | "historyIncomplete"
  | "version"
  | "status"
  | "plannedDate"
  | "plannedEndDate"
  | "workYear"
  | "withdrawn"
  | "readOnly"
  | "withdrawalUnverified"
  | "originalSchedule"
> & {
  history?: (InspectionReading["history"][number] | null)[] | null;
};

function validPeriod(period?: InspectionPeriod | null) {
  return (
    typeof period?.plannedDate === "string" &&
    typeof period.plannedEndDate === "string" &&
    period.plannedDate.length === 10 &&
    period.plannedEndDate.length === 10 &&
    Object.keys(period).length === 2 &&
    !dateProblem(period.plannedDate, period.plannedEndDate)
  );
}

export function taskEventNote(event: InspectionReading["history"][number]) {
  if (event.action === "withdraw")
    return `撤派前计划 ${event.before.plannedDate} 至 ${event.before.plannedEndDate}\n撤派原因 · ${event.note}`;
  if (event.action !== "reschedule") return event.note;
  const { before, after } = event;
  return [
    `原计划 ${before.plannedDate} 至 ${before.plannedEndDate}`,
    `调整为 ${after.plannedDate} 至 ${after.plannedEndDate}`,
    `调期原因 · ${event.note}`,
  ].join("\n");
}

export function hasWithdrawal(
  task: Pick<HistorySource, "withdrawn" | "readOnly" | "withdrawalUnverified" | "originalSchedule" | "history">,
) {
  return !!(
    task.withdrawn ||
    task.readOnly ||
    task.withdrawalUnverified ||
    task.originalSchedule ||
    (Array.isArray(task.history) && task.history.some((e) => e?.action === "withdraw"))
  );
}

export function hasTaskHistory(task: HistorySource) {
  return !hasWithdrawal(task) && validFlow(task);
}

function validFlow(task: HistorySource) {
  const { historyIncomplete, history, version, status } = task;
  if (historyIncomplete || !Array.isArray(history) || !history.length || history.length !== version) return false;

  let state: TaskStatus | undefined;
  let schedule: InspectionPeriod | undefined;
  for (const event of history) {
    if (
      typeof event?.note !== "string" ||
      typeof event.at !== "string" ||
      event.at.length < 16 ||
      !Number.isFinite(Date.parse(event.at))
    )
      return false;
    if (!state) {
      if (event.action !== "assign" || event.role !== "operator") return false;
      state = "assigned";
    } else if (event.action === "reschedule") {
      // 调期只占一个版本。首派没有日期，第一次调整的 before 保留原计划。
      const { before, after } = event;
      if (state !== "assigned" || event.role !== "operator" || Object.keys(event).length !== 6) return false;
      if (!event.note.trim() || Array.from(event.note).length > 1000) return false;
      if (!validPeriod(before) || !validPeriod(after) || samePeriod(before, after)) return false;
      if (schedule && !samePeriod(schedule, before)) return false;
      if (after.plannedDate.slice(0, 4) !== (task.workYear || before.plannedDate.slice(0, 4))) return false;
      schedule = after;
    } else {
      if (
        event.action === "assign" ||
        event.action === "withdraw" ||
        !allowedActions(event.role, state).includes(event.action)
      )
        return false;
      state = afterAction[event.action];
    }
  }
  return state === status && (!schedule || samePeriod(schedule, task));
}

// 末版单独核对。之前的版本按原流程校验，不放宽有效单或派发回执的核对规则。
export function verifiedWithdrawal(task: InspectionReading) {
  const { history, originalSchedule, version } = task;
  if (
    !Array.isArray(history) ||
    !history.length ||
    history.length !== version ||
    task.status !== "assigned" ||
    task.withdrawn !== true ||
    task.readOnly !== true ||
    task.withdrawalUnverified ||
    task.taskRevision !== undefined ||
    !originalSchedule ||
    !validPeriod(originalSchedule) ||
    task.historyIncomplete ||
    task.itemsUnverified ||
    ![task.id, task.stationId, task.title, task.planId, task.cycle, task.workPlan].every(
      (value) => typeof value === "string" && value.trim(),
    ) ||
    !task.planVersion ||
    !task.inspectionItems?.length ||
    task.result !== "" ||
    !Array.isArray(task.answers) ||
    task.answers.length ||
    task.photos?.length ||
    "inspectionRecord" in task
  )
    return false;
  const last = history.at(-1);
  const first = history[0];
  const next = history[1];
  if (
    last?.action !== "withdraw" ||
    last.role !== "operator" ||
    Object.keys(last).length !== 5 ||
    typeof last.note !== "string" ||
    !last.note.trim() ||
    Array.from(last.note).length > 1000 ||
    !validPeriod(last.before) ||
    !samePeriod(last.before, task) ||
    first?.action !== "assign" ||
    first.note !== task.title ||
    Object.keys(first).length !== 4 ||
    (next?.action !== "reschedule" && next?.action !== "withdraw") ||
    !history.every(
      (entry, i) =>
        entry && Number.isFinite(Date.parse(entry.at)) && (!i || Date.parse(entry.at) >= Date.parse(history[i - 1].at)),
    )
  )
    return false;
  const prior = history.slice(0, -1);
  return (
    validFlow({ ...task, history: prior, version: version - 1 }) &&
    samePeriod(originalSchedule, next.before) &&
    hasTaskItems(task)
  );
}

type ItemSource = Pick<Task, "itemsIncomplete" | "planVersion" | "answers"> & {
  history?: HistorySource["history"];
  inspectionItems?: (InspectionItem | null)[] | null;
  inspectionSnapshot?: string;
};

function validItem(item: InspectionItem | null): item is InspectionItem {
  if (!item) return false;
  const { id, standardId, standardName, standardVersion, target, name, standard, method, example, inputType, options } =
    item;
  if (![id, standardId, standardName, target, name, standard, method].every((v) => typeof v === "string" && v.trim()))
    return false;
  if (!Number.isInteger(standardVersion) || standardVersion < 1 || typeof example !== "string") return false;
  if (!Array.isArray(options) || !options.every((v) => typeof v === "string" && v.trim())) return false;
  if (inputType === "choice" || inputType === "multiChoice")
    return options.length > 0 && new Set(options).size === options.length;
  return (inputType === "text" || inputType === "number") && !options.length;
}

// 复用填报规则，按派单项目顺序核对。不能让同一编号的后一个答案覆盖前一个。
function submittedAnswers(items: InspectionItem[], answers?: Answer[]) {
  if (!Array.isArray(answers) || answers.length !== items.length) return;
  const values = new Map<string, Answer["value"]>();
  for (const answer of answers) {
    if (!answer || typeof answer.itemId !== "string" || values.has(answer.itemId) || Object.keys(answer).length !== 2)
      return;
    const { itemId, value } = answer;
    values.set(itemId, typeof value === "string" ? value.trim() : value);
  }
  const checked = checkItems(items, values);
  if (!checked.remaining) return checked.answers;
}

export function hasTaskItems(task: ItemSource) {
  if (task.itemsIncomplete) return false;
  if (task.planVersion !== undefined && (!Number.isInteger(task.planVersion) || task.planVersion < 1)) return false;
  const { inspectionItems: items, answers = [], history } = task;
  if (!Array.isArray(answers)) return false;
  // 旧文字单没有派单快照，也不会留下逐项提交记录。
  if (items == null || (Array.isArray(items) && !items.length)) {
    return (
      !("planVersion" in task) &&
      !("inspectionSnapshot" in task) &&
      !answers.length &&
      !(Array.isArray(history) && history.some((event) => event && typeof event === "object" && "answers" in event))
    );
  }
  if (!Array.isArray(items) || !items.every(validItem) || new Set(items.map((item) => item.id)).size !== items.length)
    return false;

  const current = answers.length ? submittedAnswers(items, answers) : [];
  if (!current) return false;
  if (!Array.isArray(history) || !history.length) return true; // 缺流转单独提示，不推断原提交内容。
  let latest: Answer[] = [];
  for (const event of history) {
    if (event?.action !== "submit") continue;
    const submitted = submittedAnswers(items, event.answers);
    if (!submitted) return false;
    latest = submitted;
  }
  // 两边都已按派单顺序整理为相同结构，重提可以改值，当前结果只与最后一次比较。
  return JSON.stringify(current) === JSON.stringify(latest);
}

export type TaskIssue = {
  historyIncomplete: boolean;
  itemsIncomplete: boolean;
  photosIncomplete?: boolean;
  reason: string;
};

export function taskVersionKey(task: Task) {
  return `${task.version}:${isSnapshot(task.taskRevision) ? task.taskRevision : ""}`;
}

export function taskIssue(task: Task): TaskIssue | undefined {
  const historyIncomplete = !hasTaskHistory(task);
  const itemsIncomplete = !hasTaskItems(task);
  const photosIncomplete = !taskPhotosConsistent(task);
  const invalidRevision = Object.hasOwn(task, "taskRevision") && !isSnapshot(task.taskRevision);
  if (!historyIncomplete && !itemsIncomplete && !photosIncomplete && !invalidRevision) return;
  const fields = [];
  if (historyIncomplete) fields.push("流转记录");
  if (itemsIncomplete) fields.push("巡检项目资料");
  if (photosIncomplete) fields.push("照片记录");
  if (invalidRevision) fields.push("任务版本依据");
  const reason =
    photosIncomplete || invalidRevision ? `${fields.join("和")}不完整或不一致` : `${fields.join("和")}不完整`;
  return { historyIncomplete, itemsIncomplete, ...(photosIncomplete && { photosIncomplete }), reason };
}

// 无法比对派单原件的旧表单仍能按现有项目办理。确定缺项时使用只读提示。
export function needsOriginalCheck(task: Task) {
  return task.itemsUnverified === true && !!task.inspectionItems?.length && !taskIssue(task);
}
