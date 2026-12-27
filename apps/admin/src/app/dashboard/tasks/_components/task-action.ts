import { ApiError, errorMessage, identityState, jsonRequest, stationPath } from "@/lib/api";
import { type Answer, allowedActions, type InspectionRecord, type Role, type Task, type TaskAction } from "@/lib/power";

import { answerValues } from "./answers";
import { completionKey, completionValues } from "./inspection-record";
import { latestPhotos, retainsPhotos, submissionPhotosMatch } from "./photo-checks";
import { type Photo, photoPayload } from "./photo-files";
import { readTaskPhoto, requireTaskScope } from "./photo-originals";
import { samePeriod } from "./plan-period";
import { taskIssue } from "./task-history";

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
  return found.length === 1 ? found[0] : undefined;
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
