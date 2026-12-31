import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Archive, CalendarRange, ClipboardPlus, CornerUpLeft, Send } from "lucide-react";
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
import { type Answer, allowedActions, type InspectionItem, roles, type Task, type TaskAction } from "@/lib/power";

import { useDiscardChanges } from "../../_components/discard-changes";
import { useStation } from "../../_components/scope";
import { Failure } from "../../_components/state";
import { inspectionTime } from "../../inspections/inspection";
import { answerText, answerValues, checkItems, type Value } from "./answers";
import { InspectionItems, inspectionLabel } from "./inspection-items";
import { completionValues, latestRecord, recordedPhotos, recordForSubmit, toSeconds } from "./inspection-record";
import { ObjectCompletion } from "./object-completion";
import { latestPhotos, taskPhotosConsistent } from "./photo-checks";
import { PhotoGallery } from "./photo-gallery";
import { initialPhotos, PhotoPicker, type PhotoSelection } from "./photo-picker";
import { PlanPeriod } from "./plan-period";
import { PendingReceipt, taskAction } from "./task-action";
import { resumeTaskFocus } from "./task-focus";
import { hasTaskHistory, hasTaskItems, needsOriginalCheck, taskEventNote, taskIssue } from "./task-history";
import { TaskFacts, TaskItems } from "./work-fields";
import { taskCaption } from "./work-task";

const actions = {
  assign: { name: "生成任务", icon: ClipboardPlus },
  reschedule: { name: "调整计划日期", icon: CalendarRange },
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
  task,
  validPhotos,
  version,
  items,
  entry,
}: {
  task: Task;
  validPhotos: boolean;
  version: number;
  items: InspectionItem[];
  entry: Task["history"][number];
}) {
  const [open, setOpen] = useState(false);
  const photos = validPhotos ? (entry.photos ?? []) : [];
  if (!items.length && !photos.length && !entry.answers?.length && !entry.inspectionRecord?.start) {
    return validPhotos && entry.photos ? <p className="text-muted-foreground mt-1 text-xs">本次未附照片。</p> : null;
  }
  const values = open && items.length && entry.answers?.length ? answerValues(entry.answers) : null;
  return (
    <details className="mt-2 space-y-2 text-[0.8125rem]" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-(--series-primary)">
        本次填报明细{(items.length > 0 || !!entry.answers?.length) && ` · ${entry.answers?.length ?? 0} 项`}
        {validPhotos && entry.photos && ` · 照片 ${photos.length} 张`}
      </summary>
      {open && entry.inspectionRecord?.start && (
        <p>
          实际执行（北京时间） {entry.inspectionRecord.start.replace("T", " ")} 至{" "}
          {entry.inspectionRecord.end?.replace("T", " ")}
        </p>
      )}
      {open && items.length > 0 && <ObjectCompletion items={items} values={completionValues(entry.inspectionRecord)} />}
      {open && photos.length > 0 && (
        <PhotoGallery task={task} taskId={task.id} photos={photos} origin={`提交 V${version}`} />
      )}
      {open && !items.length && !!entry.answers?.length && <RecordedAnswers answers={entry.answers} expanded />}
      {open && items.length > 0 && !values && <p className="text-muted-foreground text-xs">本次未记录逐项答案。</p>}
      {values && (
        <dl className="mt-2 divide-y rounded-lg border px-3 [overflow-wrap:anywhere]">
          {items.map((item) => (
            <div key={item.id} className="space-y-1 py-2">
              <dt className="text-muted-foreground">
                {item.standardName} V{item.standardVersion} · {inspectionLabel(item)}
              </dt>
              <dd className="whitespace-pre-wrap">{answerText(values.get(item.id))}</dd>
              {validPhotos &&
                recordedPhotos(entry, item.id).map((photo) => <dd key={photo.id}>对应照片 · {photo.name}</dd>)}
            </div>
          ))}
        </dl>
      )}
    </details>
  );
}

export const Timeline = memo(function Timeline({ task, compact }: { task: Task; compact?: boolean }) {
  if (!hasTaskHistory(task)) return null;
  const validPhotos = taskPhotosConsistent(task);
  const items = hasTaskItems(task) ? (task.inspectionItems ?? []) : [];
  return (
    <details open className={compact ? "space-y-4" : "space-y-4 p-4 @xl:p-5"}>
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
                    {inspectionTime(entry.at) || entry.at}
                  </time>
                </div>
                {entry.note && (
                  <p className="mt-1 text-[0.8125rem] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">
                    {taskEventNote(entry)}
                  </p>
                )}
                {entry.action === "submit" && (
                  <SubmissionDetails
                    task={task}
                    validPhotos={validPhotos}
                    version={index + 1}
                    items={items}
                    entry={entry}
                  />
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

type Decision = "" | "archive" | "return";
export type TaskDraft = {
  decision?: Decision;
  times?: { start: string; end: string };
  completion: Map<string, boolean>;
  note: string;
  values: Map<string, Value>;
  selection: PhotoSelection;
  conflict?: { message: string; conflict: boolean };
  pending?: { action: TaskAction; taskRevision?: string };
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
  work?: "view" | "maintain" | "review";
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

export function TaskDetail({ task, drafts, track, saved, refresh, work }: DetailProps) {
  const { role, station } = useStation();
  const issue = useMemo(() => taskIssue(task), [task]);
  const complete = !issue;
  const actionable =
    !work || (work === "review" && role === "reviewer") || (work === "maintain" && role === "operator");
  const available = complete && actionable ? allowedActions(role, task.status) : [];
  const submitting = available.includes("submit");
  const reviewing = available.includes("archive");
  const recorded = latestRecord(task);
  const original = useMemo(
    () => ({
      times: { start: recorded?.start ?? "", end: recorded?.end ?? "" },
      note: submitting ? task.result : "",
      selection: initialPhotos(task),
      values: answerValues(task.answers ?? []),
    }),
    [task, submitting, recorded],
  );
  const [draft] = useState(() => (complete && actionable ? drafts.get(task) : undefined));
  const [decision, decide] = useState<Decision>(draft?.decision ?? "");
  const [note, setNote] = useState(draft?.note ?? original.note);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const [selection, setSelection] = useState(draft?.selection ?? original.selection);
  const [times, setTimes] = useState(draft?.times ?? original.times);
  // 对象状态只恢复本次未提交草稿。上一次填报的声明留在处理记录中。
  const [completion, setCompletion] = useState(() => draft?.completion ?? new Map<string, boolean>());
  function changeCompletion(id: string, value: boolean | undefined) {
    setCompletion((previous) => {
      const next = new Map(previous);
      if (value === undefined) next.delete(id);
      else next.set(id, value);
      return next;
    });
  }
  const timeIssue = Boolean(times.start) !== Boolean(times.end) || toSeconds(times.start) > toSeconds(times.end);
  const [values, setValues] = useState(draft?.values ?? original.values);
  const change = useCallback((id: string, value: Value) => {
    setValues((previous) => new Map(previous).set(id, value));
  }, []);
  const items = issue?.itemsIncomplete ? undefined : (task.inspectionItems ?? undefined);
  const inspection = useMemo(() => checkItems(items, values), [items, values]);
  const [confirming, setConfirming] = useState(false);
  const write = useOperation();
  const read = useOperation({ readOnly: true });
  const [pending, setPending] = useState(draft?.pending);
  const busy = write.busy || read.busy;
  const failure = write.failure ?? draft?.conflict;
  const conflict = Boolean(failure?.conflict);
  const { preparing, photos, confirmed } = selection;
  const dirty =
    !!decision ||
    note !== original.note ||
    (submitting &&
      (preparing ||
        confirmed ||
        completion.size > 0 ||
        times.start !== original.times.start ||
        times.end !== original.times.end ||
        selection.photoItems.some((item, i) => item !== original.selection.photoItems[i]) ||
        photos.length !== original.selection.photos.length ||
        photos.some((photo, index) => photo !== original.selection.photos[index]) ||
        Array.from(values).some(([id, value]) => !sameValue(value, original.values.get(id)))));
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "只放弃这张任务的未提交修改，其他任务不受影响。");
  useLayoutEffect(() => {
    if (!submitting && !reviewing) return;
    if (dirty || conflict)
      drafts.set(task, {
        decision,
        note,
        values,
        times,
        completion,
        selection,
        pending,
        conflict: conflict ? failure : undefined,
      });
    else drafts.delete(task);
  }, [
    drafts,
    task,
    submitting,
    reviewing,
    decision,
    note,
    values,
    times,
    completion,
    selection,
    pending,
    failure,
    dirty,
    conflict,
  ]);
  // 列表只关心编辑状态，逐字输入不需要重新核对整站的历史。
  useLayoutEffect(() => {
    if (actionable) track(task, { dirty, preparing, busy, conflict });
  }, [actionable, track, task, dirty, preparing, busy, conflict]);
  const blocked = busy || conflict;
  const noteLength = Array.from(note.trim()).length;
  const waiting = task.status === "submitted" ? "待审核" : "待填报";
  const last = issue?.historyIncomplete ? undefined : task.history.at(-1);

  function canPerform(action: TaskAction) {
    if (blocked || !available.includes(action) || task.stationId !== station.id) return false;
    if (noteLength > 1000 || (action !== "archive" && !noteLength)) return false;
    if (action !== "submit") return !work || decision === action;
    return (
      !timeIssue &&
      inspection.remaining === 0 &&
      !selection.preparing &&
      (!selection.photos.length || selection.confirmed)
    );
  }

  function perform(action: TaskAction, readOnly = false) {
    if (readOnly ? busy || action !== pending?.action : !canPerform(action)) return;
    const inspectionRecord =
      action === "submit"
        ? recordForSubmit(times.start, times.end, selection.photoItems, items, completion)
        : undefined;
    const operation = { action, note: note.trim(), photos, answers: inspection.answers, inspectionRecord };
    setConfirming(false);
    const { execute } = readOnly ? read : write;
    void execute(
      async (signal) => {
        try {
          return await taskAction(signal, role, station.id, task, operation, readOnly, pending?.taskRevision);
        } catch (error) {
          if (!signal.aborted && error instanceof PendingReceipt)
            setPending({ action, taskRevision: pending?.taskRevision ?? error.taskRevision });
          throw error;
        }
      },
      (next) => {
        saved(next);
        toast.success(readOnly ? "已核对本次处理记录" : resultText[action]);
      },
    );
  }
  const workReview = reviewing && work === "review";
  const noteField = (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor="task-note">{submitting ? "巡检结果" : "审核意见"}</Label>
        <span className="text-muted-foreground text-xs tabular-nums">
          {submitting ? "必填" : "退回时必填"} · {noteLength} / 1000
        </span>
      </div>
      <Textarea
        ref={noteInput}
        id="task-note"
        required={submitting}
        aria-invalid={noteLength > 1000}
        aria-describedby={noteLength > 1000 ? "task-note-error" : undefined}
        disabled={busy}
        readOnly={conflict}
        value={note}
        rows={4}
        className="min-h-24"
        onChange={(event) => setNote(event.target.value)}
        placeholder={submitting ? "检查情况与处理结果" : undefined}
      />
      {noteLength > 1000 && (
        <p id="task-note-error" className="text-destructive text-sm">
          请将{submitting ? "巡检结果" : "审核意见"}缩短至 1000 字以内。
        </p>
      )}
    </div>
  );
  const recent = issue?.photosIncomplete ? [] : latestPhotos(task);
  const linked =
    work === "review" && complete && inspection.total > 0
      ? task.history.findLast((entry) => entry.action === "submit")
      : undefined;
  const links = linked?.inspectionRecord?.photoItems;
  const gallery =
    linked?.photos && links?.length === recent.length
      ? recent.filter((_, index) => !items?.some((item) => item.id === links[index]))
      : recent;
  return (
    <>
      <div
        className={work === "maintain" ? "space-y-4 border-b pb-4 text-sm" : "space-y-4 border-b p-4 text-sm @xl:p-5"}
      >
        {workReview && (
          <section className="space-y-3 border-b pb-4">
            <h3 className="panel-title">任务归档审核</h3>
            <label className="grid gap-2 font-medium">
              审核结果（必选）
              <select
                required
                value={decision}
                disabled={blocked}
                className="bg-background h-9 min-w-0 rounded-md border px-2 font-normal"
                onChange={(event) => decide(event.target.value as Decision)}
              >
                <option value="">请选择审核结果</option>
                <option value="archive">通过</option>
                <option value="return">退回补充</option>
              </select>
            </label>
            {noteField}
          </section>
        )}
        {work && <TaskFacts task={task} stationName={station.name} />}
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
        {submitting && (
          <fieldset disabled={blocked} className="min-w-0 space-y-2">
            <legend className="font-medium">实际执行时间（北京时间，选填）</legend>
            <div className="grid gap-3 @lg:grid-cols-2">
              {(["start", "end"] as const).map((key) => (
                <label key={key} className="grid min-w-0 gap-1">
                  {key === "start" ? "实际开始时间" : "实际结束时间"}
                  <input
                    type="datetime-local"
                    step={1}
                    value={times[key]}
                    className="bg-background w-full min-w-0 rounded-md border p-2"
                    onChange={(event) => setTimes({ ...times, [key]: event.currentTarget.value })}
                  />
                </label>
              ))}
            </div>
            {timeIssue && (
              <p role="alert" className="text-destructive">
                请同时填写起止时间，结束时间不能早于开始时间。
              </p>
            )}
          </fieldset>
        )}
        {complete && items && work !== "review" && (
          <ObjectCompletion
            items={items}
            values={submitting ? completion : completionValues(recorded)}
            disabled={blocked}
            change={submitting ? changeCompletion : undefined}
          />
        )}
        {inspection.total > 0 &&
          (work && !submitting ? (
            <TaskItems inspection={inspection} review={work === "review"} task={complete ? task : undefined} />
          ) : (
            <InspectionItems inspection={inspection} disabled={blocked} change={submitting ? change : undefined} />
          ))}
        {issue?.itemsIncomplete && !!task.answers?.length && <RecordedAnswers answers={task.answers} />}
        {task.result && !submitting && (
          <div className="space-y-1.5">
            <h3 className="font-medium">巡检结果</h3>
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">{task.result}</p>
          </div>
        )}
        {submitting && <PhotoPicker task={task} selection={selection} update={setSelection} disabled={blocked} />}
        {!submitting && !!gallery.length && (
          <div className="space-y-2">
            <h3 className="font-medium">{linked ? "整单照片" : "巡检照片"} · 虚构样例</h3>
            <PhotoGallery task={task} taskId={task.id} photos={gallery} origin="最近一次填报" />
          </div>
        )}
        {complete && !submitting && task.status !== "assigned" && !recent.length && (
          <p className="text-muted-foreground text-xs">本次未附照片。</p>
        )}
        {available.length > 0 && (
          <>
            {!workReview && noteField}
            <Failure
              failure={pending ? (read.failure ?? failure) : failure}
              onRefresh={busy || pending ? undefined : refresh}
            />
            {pending && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  aria-description="保留草稿，仅查询处理记录和本次提交的原图"
                  disabled={busy}
                  onClick={() => perform(pending.action, true)}
                >
                  {read.busy ? "正在核对…" : "只读核对本次操作"}
                </Button>
              </div>
            )}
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
                      setPending(undefined);
                      decide("");
                      setNote(original.note);
                      setTimes(original.times);
                      setCompletion(new Map());
                      setValues(original.values);
                      setSelection(original.selection);
                      requestAnimationFrame(() => resumeTaskFocus(noteInput.current));
                    })
                  }
                >
                  放弃本单修改
                </Button>
              )}
              {submitting && (
                <Button disabled={!canPerform("submit")} onClick={() => perform("submit")}>
                  {task.status === "returned" ? "重新提交" : "提交审核"}
                </Button>
              )}
              {reviewing && (
                <>
                  <Button variant="outline" disabled={!canPerform("return")} onClick={() => perform("return")}>
                    退回补充
                  </Button>
                  <Button disabled={!canPerform("archive")} onClick={() => setConfirming(true)}>
                    审核归档
                  </Button>
                  <Dialog open={confirming} onOpenChange={setConfirming}>
                    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
                      <DialogHeader>
                        <DialogTitle>确认归档这条巡检任务？</DialogTitle>
                        <DialogDescription className="[overflow-wrap:anywhere]">
                          {taskCaption(task)} · #{task.id} · V{task.version}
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
          <p className="text-muted-foreground text-sm">{work || task.status === "archived" ? "只读" : waiting}</p>
        )}
      </div>
      <Timeline task={task} compact={work === "maintain"} />
      {discardDialog}
    </>
  );
}
