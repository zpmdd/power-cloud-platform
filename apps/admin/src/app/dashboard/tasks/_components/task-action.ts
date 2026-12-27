import { ApiError, errorMessage, identityState, isSnapshot, jsonRequest, stationPath } from "@/lib/api";
import {
  type Answer,
  allowedActions,
  type InspectionReading,
  type InspectionRecord,
  type Role,
  type Task,
  type TaskAction,
} from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { dateProblem, type PlannedTask } from "../../plans/plan-dates";
import { receiptState } from "../../plans/receipt-status";
import { answerValues } from "./answers";
import { completionKey, completionValues } from "./inspection-record";
import { latestPhotos, retainsPhotos, submissionPhotosMatch } from "./photo-checks";
import { type Photo, photoPayload } from "./photo-files";
import { readTaskPhoto, requireTaskScope } from "./photo-originals";
import { samePeriod } from "./plan-period";
import { hasWithdrawal, taskIssue, verifiedWithdrawal } from "./task-history";
import { taskYear } from "./work-task";

type Operation = {
  action: TaskAction;
  note: string;
  answers: Answer[];
  photos: Photo[];
  inspectionRecord?: InspectionRecord;
};

export class PendingReceipt extends ApiError {
  constructor(
    message: string,
    readonly taskRevision?: string,
  ) {
    super(`${message} 操作可能已生效，请只读核对，勿重复提交。`, 409);
  }
}

function sameAnswers(sent: Answer[] = [], saved: Answer[] = []) {
  if (sent.length !== saved.length) return false;
  if (!sent.length) return true;
  const values = answerValues(saved);
  return sent.every(({ itemId, value }) => JSON.stringify(value) === JSON.stringify(values.get(itemId)));
}

// 归档后不再办理，服务可以省略下一次操作的依据。
export function matchesTaskAction(
  task: Task,
  next: Task,
  role: Role,
  action: TaskAction,
  note: string,
  answers?: Answer[],
  inspectionRecord?: InspectionRecord,
) {
  const last = next.history[task.version];
  const hasCompletion =
    Boolean(inspectionRecord?.objectCompletion?.length) ||
    task.history.some((entry) => entry.inspectionRecord?.objectCompletion?.length);
  if (
    hasCompletion &&
    (!task.inspectionItems?.length ||
      task.inspectionItems.length !== next.inspectionItems?.length ||
      task.inspectionItems.some((item, index) => {
        const saved = next.inspectionItems?.[index];
        return !saved || item.id !== saved.id || completionKey(item) !== completionKey(saved);
      }))
  )
    return false;
  return (
    (task.taskRevision === undefined ||
      (action === "archive" && next.taskRevision === undefined) ||
      (next.taskRevision !== undefined && next.taskRevision !== task.taskRevision)) &&
    task.planId === next.planId &&
    task.planVersion === next.planVersion &&
    task.title === next.title &&
    task.workPlan === next.workPlan &&
    task.cycle === next.cycle &&
    last?.action === action &&
    last.role === role &&
    last.note === note &&
    sameInspectionRecord(last.inspectionRecord, inspectionRecord) &&
    next.result === (action === "submit" ? note : task.result) &&
    sameAnswers(action === "submit" ? answers : task.answers, next.answers) &&
    task.history.every((entry, index) => {
      const step = next.history[index];
      return (
        entry.action === step.action &&
        entry.at === step.at &&
        entry.role === step.role &&
        entry.note === step.note &&
        (entry.action !== "reschedule" ||
          (step.action === "reschedule" &&
            samePeriod(entry.before, step.before) &&
            samePeriod(entry.after, step.after))) &&
        sameInspectionRecord(entry.inspectionRecord, step.inspectionRecord) &&
        sameAnswers(entry.answers, step.answers)
      );
    })
  );
}

function sameInspectionRecord(a?: InspectionRecord, b?: InspectionRecord) {
  if (a?.start !== b?.start || a?.end !== b?.end || JSON.stringify(a?.photoItems) !== JSON.stringify(b?.photoItems))
    return false;
  if (a?.objectCompletion === undefined && b?.objectCompletion === undefined) return true;
  const first = completionValues(a);
  const second = completionValues(b);
  return (
    first.size === a?.objectCompletion?.length &&
    second.size === b?.objectCompletion?.length &&
    first.size === second.size &&
    Array.from(first).every(([id, value]) => second.get(id) === value)
  );
}

// 只读核对使用本站列表，绝不重放写请求，也不以整站结果替换其他任务的草稿。
async function readReceipt(role: Role, task: Task, signal: AbortSignal) {
  const tasks = await jsonRequest<(Task | null)[]>(role, stationPath(task.stationId, "tasks"), signal);
  if (!Array.isArray(tasks) || tasks.some((item) => item?.stationId !== task.stationId)) return;
  const found = tasks.filter((item) => item?.id === task.id);
  if (found.length) return found.length === 1 ? found[0] : undefined;
  const path = stationPath(task.stationId, `tasks/${encodeURIComponent(task.id)}/withdrawal`);
  const check = await jsonRequest<{ task: InspectionReading; original: PlannedTask | null; candidate: boolean } | null>(
    role,
    path,
    signal,
  );
  if (!check || check.task.stationId !== task.stationId || check.task.id !== task.id) return;
  if (
    check.original &&
    verifiedWithdrawal(check.task) &&
    sameOrder(task, check.task) &&
    receiptState(check.original, [], check).kind === "withdrawn"
  )
    throw new ApiError(`原号已撤派，留存版本 V${check.task.version}。请在撤派留存中核对，原稿未改动。`, 409);
  if (hasWithdrawal(check.task)) throw new ApiError("原号撤派资料待核，请只读核对留存，原稿未改动。", 409);
}

export type AdjustableTask = PlannedTask & {
  plannedDate: string;
  planVersion: number;
  taskRevision: string;
  inspectionSnapshot?: string;
};

export function canAdjustPlan(task: PlannedTask, stationId: string): task is AdjustableTask {
  return (
    task.stationId === stationId &&
    typeof task.id === "string" &&
    !!task.id.trim() &&
    task.status === "assigned" &&
    isSnapshot(task.taskRevision) &&
    typeof task.planId === "string" &&
    !!task.planId.trim() &&
    Number.isSafeInteger(task.planVersion) &&
    !!task.workPlan?.trim() &&
    !!task.cycle?.trim() &&
    !!task.plannedDate &&
    (task.plannedEndDate === undefined || !!task.plannedEndDate) &&
    !dateProblem(task.plannedDate, task.plannedEndDate ?? task.plannedDate) &&
    !!task.inspectionItems?.length &&
    !task.itemsUnverified &&
    (!("inspectionSnapshot" in task) || isSnapshot(task.inspectionSnapshot)) &&
    !taskIssue(task) &&
    task.result === "" &&
    !task.answers?.length &&
    !task.photos?.length &&
    !("inspectionRecord" in task) &&
    task.history.every(
      (event) =>
        (event.action === "assign" || event.action === "reschedule") &&
        !("result" in event || "answers" in event || "photos" in event || "inspectionRecord" in event),
    )
  );
}

export type PlanChange = {
  plannedDate: string;
  plannedEndDate: string;
  reason: string;
  confirmedNotStarted: boolean;
  confirmedOfflineDrafts: boolean;
};

export function planChangeProblem(task: AdjustableTask, change: PlanChange) {
  const { plannedDate, plannedEndDate } = change;
  if (!plannedDate) return "请选择新开始日期。";
  const year = taskYear(task);
  if (plannedDate.slice(0, 4) !== year) return `新开始日期须在 ${year} 年内，结束日期可跨年。`;
  const issue = dateProblem(plannedDate, plannedEndDate);
  if (issue) return issue;
  if (samePeriod(task, { plannedDate, plannedEndDate: plannedEndDate || plannedDate })) return "请更改开始或结束日期。";
  const reason = trimFormText(change.reason);
  if (!reason || Array.from(reason).length > 1000) return "请填写 1 至 1000 字的调整原因。";
  if (!change.confirmedNotStarted || !change.confirmedOfflineDrafts) return "请分别确认尚未开工和已协调离线草稿。";
}

// 按派发时的项目顺序和原有历史核对，不使用当前方案替代旧版本。
function sameOrder(
  task: Task & { inspectionSnapshot?: string },
  next: InspectionReading & { inspectionSnapshot?: string },
) {
  return (
    task.id === next.id &&
    task.title === next.title &&
    task.planId === next.planId &&
    task.planVersion === next.planVersion &&
    task.workPlan === next.workPlan &&
    task.cycle === next.cycle &&
    task.workYear === next.workYear &&
    task.occurrence === next.occurrence &&
    task.inspectionSnapshot === next.inspectionSnapshot &&
    JSON.stringify(task.inspectionItems) === JSON.stringify(next.inspectionItems) &&
    JSON.stringify(task.history) === JSON.stringify(next.history.slice(0, task.version))
  );
}

export function matchesPlanChange(task: AdjustableTask, next: PlannedTask, change: PlanChange) {
  if (
    !canAdjustPlan(next, task.stationId) ||
    next.version !== task.version + 1 ||
    next.taskRevision === task.taskRevision
  )
    return false;
  const last = next.history[task.version];
  return (
    sameOrder(task, next) &&
    last.action === "reschedule" &&
    last.note === trimFormText(change.reason) &&
    samePeriod(last.before, task) &&
    last.after.plannedDate === change.plannedDate &&
    last.after.plannedEndDate === (change.plannedEndDate || change.plannedDate)
  );
}

export async function adjustPlan(
  signal: AbortSignal,
  role: Role,
  stationId: string,
  task: AdjustableTask,
  change: PlanChange,
) {
  const { account } = identityState.getState();
  requireTaskScope(account, role, stationId, signal);
  if (role !== "operator" || !canAdjustPlan(task, stationId)) throw new ApiError("请重新核对本站未执行任务。", 409);
  const issue = planChangeProblem(task, change);
  if (issue) throw new ApiError(issue, 400);
  const current = await readReceipt(role, task, signal).catch((error: unknown) => {
    signal.throwIfAborted();
    throw new ApiError(`未能核对原单，本次未提交调整。${errorMessage(error)}`, 409);
  });
  requireTaskScope(account, role, stationId, signal);
  if (
    !current ||
    !canAdjustPlan(current, stationId) ||
    current.version !== task.version ||
    current.taskRevision !== task.taskRevision ||
    !samePeriod(current, task) ||
    !sameOrder(task, current)
  )
    throw new ApiError("当前任务已变化，请重新加载后按原单号核对。", 409);
  const { plannedDate, plannedEndDate, confirmedNotStarted, confirmedOfflineDrafts } = change;
  const next = await jsonRequest<PlannedTask>(
    role,
    stationPath(stationId, `tasks/${encodeURIComponent(task.id)}`),
    signal,
    {
      method: "PUT",
      body: {
        version: task.version,
        taskRevision: task.taskRevision,
        plannedDate,
        ...(plannedEndDate && plannedEndDate !== plannedDate && { plannedEndDate }),
        reason: trimFormText(change.reason),
        confirmedNotStarted,
        confirmedOfflineDrafts,
      },
    },
  );
  requireTaskScope(account, role, stationId, signal);
  if (!next || !matchesPlanChange(task, next, change)) throw new PendingReceipt("调期回执与原单或新计划不符。");
  return next;
}

export async function taskAction(
  signal: AbortSignal,
  role: Role,
  stationId: string,
  task: Task,
  operation: Operation,
  readOnly = false,
  expectedRevision?: string,
) {
  const { account } = identityState.getState();
  const { action, note, answers, photos } = operation;
  requireTaskScope(account, role, stationId, signal);
  if (task.stationId !== stationId || !allowedActions(role, task.status).includes(action))
    throw new ApiError("当前站点或身份无法办理这张任务。", 403);
  if (taskIssue(task)) throw new ApiError("任务资料不完整，请重新核对。", 409);
  let next: Task | null | undefined;
  if (readOnly) {
    next = await readReceipt(role, task, signal);
  } else {
    const body = {
      action,
      note,
      version: task.version,
      taskRevision: task.taskRevision,
      ...(action === "submit" && answers.length && { answers }),
      ...(action === "submit" && photos.length && { photos: photos.map(photoPayload) }),
      ...(action === "submit" && operation.inspectionRecord && { inspectionRecord: operation.inspectionRecord }),
    };
    if (action === "submit" && new TextEncoder().encode(JSON.stringify(body)).byteLength > 4 * 1024 * 1024)
      throw new ApiError("本次填报超过 4 MiB，请减少照片、精简内容或拆分巡检方案后重新派单。", 413);
    next = await jsonRequest<Task | null>(
      role,
      stationPath(stationId, `tasks/${encodeURIComponent(task.id)}/actions`),
      signal,
      {
        method: "POST",
        body,
      },
    ).catch((error: unknown) => {
      signal.throwIfAborted();
      if (error instanceof ApiError && error.status < 500 && error.status !== 408) throw error;
      throw new PendingReceipt("未能确认操作结果。");
    });
  }
  try {
    requireTaskScope(account, role, stationId, signal);
    if (
      next?.stationId !== stationId ||
      next.id !== task.id ||
      (expectedRevision !== undefined && next.taskRevision !== expectedRevision) ||
      next.version !== task.version + 1 ||
      !samePeriod(task, next)
    )
      throw new PendingReceipt("未找到与本次操作相符的任务版本。");
    const issue = taskIssue(next);
    if (issue) throw new PendingReceipt(`返回的${issue.reason}。`);
    if (!matchesTaskAction(task, next, role, action, note, answers, operation.inspectionRecord))
      throw new PendingReceipt("处理记录或填报结果与本次操作不符。");
    if (action === "submit") {
      if (!submissionPhotosMatch(photos, task, next)) throw new PendingReceipt("返回的照片与选图或原记录不符。");
      const refs = latestPhotos(next);
      for (const [index, photo] of photos.entries()) {
        requireTaskScope(account, role, stationId, signal);
        try {
          await readTaskPhoto(
            role,
            stationId,
            task.id,
            refs[index],
            signal,
            task,
            "dataUrl" in photo ? photo.dataUrl : undefined,
          );
        } catch (error) {
          throw new PendingReceipt(
            `第 ${index + 1} 张${"id" in photo ? "沿用图" : "新图"}未通过核对。${errorMessage(error)}`,
            next.taskRevision,
          );
        }
      }
    } else if (!retainsPhotos(task, next)) throw new PendingReceipt("原有照片记录已变化。");
    requireTaskScope(account, role, stationId, signal);
    return next;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof PendingReceipt) throw error;
    throw new PendingReceipt("未能核对处理记录。");
  }
}
