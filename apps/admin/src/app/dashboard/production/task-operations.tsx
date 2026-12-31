import { useState } from "react";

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
import { ApiError } from "@/lib/api";

import { useStation } from "../_components/scope";
import { focusDialogTitle } from "./dialog-focus";
import {
  type ProductionTask,
  projectName,
  type Review,
  reschedule,
  reviewTasks,
  scheduleError,
  taskIssues,
} from "./production";
import { ScheduleFields } from "./schedule-fields";
import { checkTaskReceipt, Report, useTaskForm } from "./task-dialog";

type Callbacks = { stale: boolean; close: () => void; refresh: () => void };

export function TaskSummary({ task }: { task: Pick<ProductionTask, "id" | "startDate" | "endDate" | "project"> }) {
  return (
    <p className="text-muted-foreground flex flex-wrap items-baseline gap-x-3 tabular-nums">
      <span className="whitespace-nowrap">工单 #{task.id.slice(-10)}</span>
      <span>
        <time className="whitespace-nowrap" dateTime={task.startDate}>
          {task.startDate}
        </time>{" "}
        <span className="whitespace-nowrap">
          至 <time dateTime={task.endDate}>{task.endDate}</time>
        </span>
      </span>
      <span className="flex min-w-0 items-baseline gap-x-1">
        <span className="whitespace-nowrap">项目部</span>
        <span className="wrap-anywhere whitespace-pre-wrap">{projectName(task)}</span>
      </span>
    </p>
  );
}

export function rescheduleHint(unchanged: boolean, reason: string) {
  if (!unchanged) return "保存后保留原日期和调整原因。";
  return reason.trim() ? "请更改开始或结束日期。" : "";
}

export function RescheduleDialog({
  task,
  stale,
  saved,
  close,
  refresh,
}: Callbacks & {
  task: ProductionTask;
  saved: (task: ProductionTask) => void;
}) {
  const { station, role } = useStation();
  const [reason, setReason] = useState("");
  const [dates, setDates] = useState({ startDate: task.startDate, endDate: task.endDate });
  const unchanged = dates.startDate === task.startDate && dates.endDate === task.endDate;
  const form = useTaskForm({ stale, dirty: !unchanged || !!reason, label: "计划日期和调期原因", close, refresh });
  const { busy, blocked } = form;
  const valid = !blocked && !taskIssues(task) && !unchanged && !scheduleError(dates) && Boolean(reason.trim());
  const hint = rescheduleHint(unchanged, reason);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) form.requestClose();
      }}
    >
      <DialogContent
        onOpenAutoFocus={focusDialogTitle}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>调整计划日期</DialogTitle>
          <DialogDescription>
            {station.name} · 待填报 · V{task.version}
          </DialogDescription>
        </DialogHeader>
        <div className="bg-muted/60 space-y-1 rounded-lg p-3 text-sm">
          <p className="font-medium [overflow-wrap:anywhere]">{task.title}</p>
          <TaskSummary task={task} />
        </div>
        <form
          id="production-reschedule"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid && role === "operator" && task.stationId === station.id && task.status === "assigned") {
              form.submit(
                async (signal) =>
                  checkTaskReceipt(task, await reschedule(signal, role, task, dates, reason), {
                    action: "reschedule",
                    dates,
                    note: reason,
                  }),
                saved,
              );
            }
          }}
        >
          <ScheduleFields value={dates} change={setDates} disabled={blocked} />
          <div className="space-y-2">
            <Label htmlFor="production-reschedule-note">调整原因（必填）</Label>
            <Textarea
              id="production-reschedule-note"
              aria-describedby={hint ? "production-reschedule-hint" : undefined}
              value={reason}
              disabled={busy}
              readOnly={form.reload}
              maxLength={1000}
              required
              onChange={(event) => setReason(event.target.value)}
            />
            {hint && (
              <p id="production-reschedule-hint" role="status" className="text-muted-foreground">
                {hint}
              </p>
            )}
          </div>
          {form.error}
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={form.requestClose}>
            {form.reload ? "关闭并刷新" : "取消"}
          </Button>
          <Button form="production-reschedule" type="submit" disabled={!valid}>
            {busy ? "正在保存…" : "确认调整"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {form.discardDialog}
    </Dialog>
  );
}

export function checkReviewReceipt(
  tasks: ProductionTask[],
  result: { tasks: ProductionTask[] } | null | undefined,
  review: Review,
) {
  if (
    !Array.isArray(result?.tasks) ||
    result.tasks.length !== tasks.length ||
    !tasks.length ||
    new Set(tasks.map((task) => task.id)).size !== tasks.length
  ) {
    throw new ApiError("批量审核回执与所选工单不符，请核对记录，勿重复提交。", 502);
  }
  for (const [index, task] of tasks.entries()) checkTaskReceipt(task, result.tasks[index], review);
  return result;
}

export function ReviewDialog({
  tasks,
  stale,
  action,
  close,
  refresh,
}: Callbacks & {
  tasks: ProductionTask[];
  action: Review["action"];
}) {
  const { station, role } = useStation();
  const [note, setNote] = useState("");
  const returning = action === "return";
  const form = useTaskForm({
    stale,
    dirty: !!note,
    label: returning ? "批量退回原因" : "批量审核意见",
    close,
    refresh,
  });
  const { busy, blocked } = form;
  const valid = !blocked && tasks.length > 0 && (!returning || Boolean(note.trim()));
  const issues = tasks.map(taskIssues);
  const verb = returning ? "退回" : "通过并归档";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) form.requestClose();
      }}
    >
      <DialogContent
        onOpenAutoFocus={focusDialogTitle}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>
            结果审核 · 批量{verb} · {tasks.length} 条
          </DialogTitle>
          <DialogDescription>{station.name} · 任一工单版本变化，整批不保存。</DialogDescription>
        </DialogHeader>
        <ol className="divide-y" aria-label="待核对的生产工单">
          {tasks.map((task, index) => (
            <li key={task.id} className="space-y-2 py-3 text-sm wrap-anywhere first:pt-0 last:pb-0">
              <p className="font-medium">
                {index + 1}. {task.title} · V{task.version}
              </p>
              <TaskSummary task={task} />
              {issues[index] ? (
                <p className="text-destructive" role="alert">
                  {issues[index]}，请关闭后重新核对。
                </p>
              ) : (
                <Report items={task.items} values={task.itemResults} note={task.result} />
              )}
            </li>
          ))}
        </ol>
        <form
          id="production-review"
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (
              !valid ||
              role !== "reviewer" ||
              !tasks.every((task) => task.stationId === station.id && task.status === "submitted")
            )
              return;
            form.submit(
              async (signal) => {
                const review = { action, note };
                const result = await reviewTasks(signal, role, station.id, tasks, review);
                return checkReviewReceipt(tasks, result, review);
              },
              (result) => {
                toast.success(`已${verb} ${result.tasks.length} 条生产任务`);
                refresh();
              },
            );
          }}
        >
          <Label htmlFor="production-batch-note">{returning ? "统一退回原因（必填）" : "统一审核意见（选填）"}</Label>
          <Textarea
            id="production-batch-note"
            value={note}
            maxLength={1000}
            required={returning}
            disabled={busy}
            readOnly={form.reload}
            onChange={(event) => setNote(event.target.value)}
          />
          {form.error}
        </form>
        <DialogFooter>
          {!returning && <p className="basis-full font-medium">审核通过后全部归档，不能再次退回。</p>}
          <Button variant="outline" disabled={busy} onClick={form.requestClose}>
            {form.reload ? "关闭并刷新" : "取消"}
          </Button>
          <Button form="production-review" type="submit" disabled={!valid || issues.some(Boolean)}>
            {busy ? "正在提交…" : `确认${verb}`}
          </Button>
        </DialogFooter>
      </DialogContent>
      {form.discardDialog}
    </Dialog>
  );
}
