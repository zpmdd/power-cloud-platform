import { memo, useCallback, useLayoutEffect, useMemo, useState } from "react";

import { Archive, ArrowLeft, ClipboardPlus, CornerUpLeft, Send } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, fetchFile, jsonRequest, stationPath } from "@/lib/api";
import {
  type Answer,
  allowedActions,
  type InspectionItem,
  roles,
  type Task,
  type TaskAction,
  timestamp,
} from "@/lib/power";

import { useDiscardChanges } from "../../_components/discard-changes";
import { useStation } from "../../_components/scope";
import { Failure } from "../../_components/state";
import { answerText, answerValues, checkItems, type Value } from "./answers";
import { InspectionItems } from "./inspection-items";
import { submissionPhotosMatch, uploadedBytesMatch } from "./photo-checks";
import { photoPayload } from "./photo-files";
import { PhotoGallery } from "./photo-gallery";
import { initialPhotos, PhotoPicker, type PhotoSelection } from "./photo-picker";
import { PlanPeriod, samePeriod } from "./plan-period";
import { hasTaskHistory, hasTaskItems, needsOriginalCheck, taskIssue } from "./task-history";

const actions = {
  assign: { name: "生成任务", icon: ClipboardPlus },
  submit: { name: "提交审核", icon: Send },
  return: { name: "退回补充", icon: CornerUpLeft },
  archive: { name: "审核归档", icon: Archive },
};

function RecordedAnswers({ answers, expanded = false }: { answers: Answer[]; expanded?: boolean }) {
  return (
    <details open={expanded} className="space-y-2 text-[0.8125rem]">
      <summary className="cursor-pointer text-(--series-primary)">按原项目编号查看答案（{answers.length} 项）</summary>
      <dl className="divide-y rounded-lg border px-3 [overflow-wrap:anywhere]">
        {answers.map(({ itemId, value }) => (
          <div key={itemId} className="space-y-1 py-2">
            <dt className="text-muted-foreground">{itemId}</dt>
            <dd className="whitespace-pre-wrap">{answerText(value)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function SubmissionDetails({
  taskId,
  version,
  items,
  entry,
}: {
  taskId: string;
  version: number;
  items: InspectionItem[];
  entry: Task["history"][number];
}) {
  const [open, setOpen] = useState(false);
  const photos = entry.photos ?? [];
  if (!items.length && !photos.length && !entry.answers?.length) {
    return entry.photos ? <p className="text-muted-foreground mt-1 text-xs">本次未附照片。</p> : null;
  }
  const values = open && items.length && entry.answers?.length ? answerValues(entry.answers) : null;
  return (
    <details className="mt-2 space-y-2 text-[0.8125rem]" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-(--series-primary)">
        本次填报明细{(items.length > 0 || !!entry.answers?.length) && ` · ${entry.answers?.length ?? 0} 项`}
        {entry.photos && ` · 照片 ${photos.length} 张`}
      </summary>
      {open && photos.length > 0 && <PhotoGallery taskId={taskId} photos={photos} origin={`提交 V${version}`} />}
      {open && !items.length && !!entry.answers?.length && <RecordedAnswers answers={entry.answers} expanded />}
      {open && items.length > 0 && !values && <p className="text-muted-foreground text-xs">本次未记录逐项答案。</p>}
      {values && (
        <dl className="mt-2 divide-y rounded-lg border px-3 [overflow-wrap:anywhere]">
          {items.map((item) => (
            <div key={item.id} className="space-y-1 py-2">
              <dt className="text-muted-foreground">
                {item.standardName} V{item.standardVersion} · {item.target} · {item.name}
              </dt>
              <dd className="whitespace-pre-wrap">{answerText(values.get(item.id))}</dd>
            </div>
          ))}
        </dl>
      )}
    </details>
  );
}

export const Timeline = memo(function Timeline({ task }: { task: Task }) {
  if (!hasTaskHistory(task)) return null;
  const items = hasTaskItems(task) ? (task.inspectionItems ?? []) : [];
  return (
    <details open className="space-y-4 p-4 @xl:p-5">
      <summary className="panel-title cursor-pointer">
        处理记录{" "}
        <span className="text-muted-foreground ml-1 text-xs font-normal">{task.history.length} 条 · 东八区</span>
      </summary>
      <ol className="space-y-0">
        {task.history.map((entry, index) => {
          const { name, icon: Icon } = actions[entry.action];
          const resubmitted = entry.action === "submit" && task.history[index - 1]?.action === "return";
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: History is append-only, with one row per task version, and timestamps can repeat.
              key={index + 1}
              className="relative flex gap-3 pb-5 not-last:before:absolute not-last:before:inset-y-0 not-last:before:left-3.5 not-last:before:border-l last:pb-0"
            >
              <span className="bg-card text-muted-foreground relative grid size-7 shrink-0 place-items-center rounded-full border">
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1 pt-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <strong className="text-[0.8125rem] font-medium">{resubmitted ? "重新提交" : name}</strong>
                  <span className="text-muted-foreground text-xs">{roles[entry.role].name}</span>
                  <time dateTime={entry.at} className="text-muted-foreground text-xs tabular-nums @2xl:ml-auto">
                    {timestamp(entry.at)}
                  </time>
                </div>
                {entry.note && (
                  <p className="mt-1 text-[0.8125rem] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">
                    {entry.note}
                  </p>
                )}
                {entry.action === "submit" && (
                  <SubmissionDetails taskId={task.id} version={index + 1} items={items} entry={entry} />
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </details>
  );
});

const resultText = { submit: "巡检结果已提交", return: "已退回，等待补充", archive: "任务已归档" };

export type TaskDraft = {
  note: string;
  values: Map<string, Value>;
  selection: PhotoSelection;
  conflict?: { message: string; conflict: boolean };
};

export type EditState = { dirty: boolean; preparing: boolean; busy: boolean; conflict: boolean };

function sameValue(value: Value, original?: Value) {
  if (!value.length) return !original?.length;
  if (typeof value === "string") return value === original;
  return (
    Array.isArray(original) && value.length === original.length && value.every((option) => original.includes(option))
  );
}

type DetailProps = {
  task: Task;
  drafts: WeakMap<Task, TaskDraft>;
  track: (task: Task, state: EditState) => void;
  saved: (task: Task) => void;
  refresh: () => void;
};

export function OriginalItemsNotice({ task, compact = false }: { task: Task; compact?: boolean }) {
  if (!needsOriginalCheck(task)) return null;
  if (compact) {
    return <span className="block text-xs font-medium text-amber-800 dark:text-amber-300">请核对原派单项目</span>;
  }
  return (
    <span className="block rounded-lg bg-amber-500/10 p-3 text-left leading-relaxed text-amber-900 dark:text-amber-200">
      系统未保留足够的派单依据，无法确认项目是否齐全。请对照原派单逐项核对。
    </span>
  );
}

export function TaskDetail({ task, drafts, track, saved, refresh }: DetailProps) {
  const { role, station } = useStation();
  const issue = useMemo(() => taskIssue(task), [task]);
  const complete = !issue;
  const available = complete ? allowedActions(role, task.status) : [];
  const submitting = available.includes("submit");
  const reviewing = available.includes("archive");
  const original = useMemo(
    () => ({
      note: submitting ? task.result : "",
      selection: initialPhotos(task),
      values: answerValues(task.answers ?? []),
    }),
    [task, submitting],
  );
  const [draft] = useState(() => (complete ? drafts.get(task) : undefined));
  const [note, setNote] = useState(draft?.note ?? original.note);
  const [selection, setSelection] = useState(draft?.selection ?? original.selection);
  const [values, setValues] = useState(draft?.values ?? original.values);
  const change = useCallback((id: string, value: Value) => {
    setValues((previous) => new Map(previous).set(id, value));
  }, []);
  const items = issue?.itemsIncomplete ? undefined : (task.inspectionItems ?? undefined);
  const inspection = useMemo(() => checkItems(items, values), [items, values]);
  const [confirming, setConfirming] = useState(false);
  const { busy, failure: requestFailure, execute } = useOperation();
  const failure = requestFailure ?? draft?.conflict;
  const conflict = Boolean(failure?.conflict);
  const { preparing, photos, confirmed } = selection;
  const dirty =
    note !== original.note ||
    (submitting &&
      (preparing ||
        confirmed ||
        photos.length !== original.selection.photos.length ||
        photos.some((photo, index) => photo !== original.selection.photos[index]) ||
        Array.from(values).some(([id, value]) => !sameValue(value, original.values.get(id)))));
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "只放弃这张任务的未提交修改，其他任务不受影响。");
  useLayoutEffect(() => {
    if (!submitting && !reviewing) return;
    if (dirty || conflict) drafts.set(task, { note, values, selection, conflict: conflict ? failure : undefined });
    else drafts.delete(task);
  }, [drafts, task, submitting, reviewing, note, values, selection, failure, dirty, conflict]);
  // 列表只关心编辑状态，逐字输入不需要重新核对整站的历史。
  useLayoutEffect(() => {
    track(task, { dirty, preparing, busy, conflict });
  }, [track, task, dirty, preparing, busy, conflict]);
  const blocked = busy || conflict;
  const noteLength = Array.from(note.trim()).length;
  const waiting = task.status === "submitted" ? "等待审核员处理。" : "等待运行员填报巡检结果。";
  const last = issue?.historyIncomplete ? undefined : task.history.at(-1);

  function canPerform(action: TaskAction) {
    if (blocked || !available.includes(action) || task.stationId !== station.id) return false;
    if (noteLength > 1000 || (action !== "archive" && !noteLength)) return false;
    if (action !== "submit") return true;
    return inspection.remaining === 0 && !selection.preparing && (!selection.photos.length || selection.confirmed);
  }

  function perform(action: TaskAction) {
    if (!canPerform(action)) return;
    const body = {
      action,
      note: note.trim(),
      version: task.version,
      ...(action === "submit" && inspection.total > 0 && { answers: inspection.answers }),
      ...(action === "submit" && selection.photos.length > 0 && { photos: selection.photos.map(photoPayload) }),
    };
    setConfirming(false);
    void execute(
      async (signal) => {
        if (action === "submit" && new TextEncoder().encode(JSON.stringify(body)).byteLength > 4 * 1024 * 1024)
          throw new ApiError("本次填报超过 4 MiB，请减少照片、精简内容或拆分巡检方案后重新派单。", 413);
        const next = await jsonRequest<Task | null>(
          role,
          stationPath(station.id, `tasks/${encodeURIComponent(task.id)}/actions`),
          signal,
          {
            method: "POST",
            body,
          },
        ).catch((error: unknown) => {
          if (error instanceof ApiError && error.status < 500) throw error;
          throw new ApiError("未能确认操作结果，请重新加载后核对任务状态。", 409);
        });
        if (next?.stationId !== station.id || next.id !== task.id)
          throw new ApiError("返回的任务与当前任务不符，请重新加载后核对。", 409);
        if (next.version !== task.version + 1 || !samePeriod(task, next))
          throw new ApiError("返回的任务版本或计划期与预期不符，请重新加载后核对。", 409);
        const responseIssue = taskIssue(next);
        if (responseIssue)
          throw new ApiError(`操作可能已生效，但返回的${responseIssue.reason}，请重新加载后核对。`, 409);
        if (next.history.at(-1)?.action !== action)
          throw new ApiError("返回的处理记录与本次操作不符，请重新加载后核对。", 409);
        if (action === "submit") {
          if (!submissionPhotosMatch(selection.photos, task, next))
            throw new ApiError("任务可能已提交，但返回的照片与选图不符，请重新加载后核对。", 409);
          const path = stationPath(station.id, `evidence/${encodeURIComponent(task.id)}`);
          const verified = await uploadedBytesMatch(selection.photos, next.photos, signal, (id, lifetime) =>
            fetchFile(role, `${path}/${encodeURIComponent(id)}`, lifetime),
          );
          if (!verified)
            throw new ApiError("任务可能已提交，未能按编号核对新照片。请重新加载后查看，勿重复提交。", 409);
        }
        return next;
      },
      (next) => {
        saved(next);
        toast.success(resultText[action]);
      },
    );
  }
  return (
    <>
      <div className="space-y-4 border-b p-4 text-sm @xl:p-5">
        <OriginalItemsNotice task={task} />
        {issue && (
          <p role="alert" className="rounded-lg bg-amber-500/10 p-3 leading-relaxed text-amber-900 dark:text-amber-200">
            {issue.reason}，仅可查看现有资料，无法填报或审核。请核实原始记录后刷新数据。
          </p>
        )}
        {last?.action === "return" && (
          <div className="space-y-1 rounded-lg bg-red-500/5 p-3 text-red-700 dark:text-red-300">
            <p className="flex items-center gap-2 font-medium">
              <CornerUpLeft className="size-4" />
              退回原因
            </p>
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{last.note}</p>
          </div>
        )}
        {inspection.total > 0 && (
          <InspectionItems inspection={inspection} disabled={blocked} change={submitting ? change : undefined} />
        )}
        {issue?.itemsIncomplete && !!task.answers?.length && <RecordedAnswers answers={task.answers} />}
        {task.result && !submitting && (
          <div className="space-y-1.5">
            <h3 className="font-medium">巡检结果</h3>
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">{task.result}</p>
          </div>
        )}
        {submitting && <PhotoPicker task={task} selection={selection} update={setSelection} disabled={blocked} />}
        {!submitting && !issue?.photosIncomplete && !!task.photos?.length && (
          <div className="space-y-2">
            <h3 className="font-medium">巡检照片 · 虚构样例</h3>
            <PhotoGallery taskId={task.id} photos={task.photos} origin="最近一次填报" />
          </div>
        )}
        {complete && !submitting && task.status !== "assigned" && !task.photos?.length && (
          <p className="text-muted-foreground text-xs">本次未附照片。</p>
        )}
        {available.length > 0 && (
          <>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="task-note">{submitting ? "巡检结果" : "审核意见"}</Label>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {submitting ? "必填" : "退回时必填"} · {noteLength} / 1000
                </span>
              </div>
              <Textarea
                id="task-note"
                required={submitting}
                aria-invalid={noteLength > 1000}
                aria-describedby={noteLength > 1000 ? "task-note-error" : undefined}
                disabled={blocked}
                value={note}
                rows={4}
                className="min-h-24"
                onChange={(event) => setNote(event.target.value)}
                placeholder={
                  submitting ? "记录现场检查情况、发现的问题和处理结果" : "退回时请说明需补充的内容，归档时可选填"
                }
              />
              {noteLength > 1000 && (
                <p id="task-note-error" className="text-destructive text-xs">
                  请将{submitting ? "巡检结果" : "审核意见"}缩短至 1000 字以内。
                </p>
              )}
            </div>
            <Failure failure={failure} onRefresh={refresh} />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="text-muted-foreground mr-auto text-xs">
                <PlanPeriod task={task} />
              </span>
              {dirty && (
                <Button
                  variant="outline"
                  disabled={busy || preparing}
                  onClick={() =>
                    confirmDiscard(() => {
                      setNote(original.note);
                      setValues(original.values);
                      setSelection(original.selection);
                    })
                  }
                >
                  放弃本单修改
                </Button>
              )}
              {submitting && (
                <Button disabled={!canPerform("submit")} onClick={() => perform("submit")}>
                  <Send />
                  {task.status === "returned" ? "重新提交" : "提交审核"}
                </Button>
              )}
              {reviewing && (
                <>
                  <Button variant="outline" disabled={!canPerform("return")} onClick={() => perform("return")}>
                    <ArrowLeft />
                    退回补充
                  </Button>
                  <Button disabled={!canPerform("archive")} onClick={() => setConfirming(true)}>
                    <Archive />
                    审核归档
                  </Button>
                  <Dialog open={confirming} onOpenChange={setConfirming}>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>确认归档这条巡检任务？</DialogTitle>
                        <DialogDescription className="[overflow-wrap:anywhere]">
                          {task.title} · #{task.id} · V{task.version}
                          <span className="my-1 block">
                            <PlanPeriod task={task} />
                          </span>
                          <OriginalItemsNotice task={task} />
                          归档后将保留全部处理记录，无法再次退回。
                        </DialogDescription>
                      </DialogHeader>
                      <DialogFooter>
                        <Button variant="outline" onClick={() => setConfirming(false)}>
                          取消
                        </Button>
                        <Button disabled={!canPerform("archive")} onClick={() => perform("archive")}>
                          确认归档
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </>
              )}
            </div>
          </>
        )}
        {complete && !available.length && (
          <p className="text-muted-foreground text-[0.8125rem]">
            {task.status === "archived" ? "任务已归档，处理记录只读。" : waiting}
          </p>
        )}
      </div>
      <Timeline task={task} />
      {discardDialog}
    </>
  );
}
