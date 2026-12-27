import { useLayoutEffect, useRef, useState } from "react";

import { cn } from "cn";
import { Archive, CornerUpLeft, ListChecks } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, identityState, jsonRequest, stationPath } from "@/lib/api";
import type { Role, Task } from "@/lib/power";

import { useDiscardChanges } from "../../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../../_components/scope";
import { Empty, Failure } from "../../_components/state";
import { latestPhotos, retainsPhotos } from "./photo-checks";
import { requireTaskScope } from "./photo-originals";
import { PlanPeriod, samePeriod } from "./plan-period";
import { matchesTaskAction } from "./task-action";
import { OriginalItemsNotice, Timeline } from "./task-detail";
import { needsOriginalCheck, taskIssue, taskVersionKey } from "./task-history";
import { taskCaption } from "./work-task";

export const reviewLimit = 20;
type ReviewProps = {
  tasks: Task[];
  preselected?: boolean;
  excluded: string;
  dirtyCount: number;
  reload: () => void;
  saved: (tasks: Task[]) => void;
};
type Decision = { action: "return" | "archive"; tasks: Task[] };

export async function reviewTasks(
  role: Role,
  stationId: string,
  decision: Decision,
  note: string,
  signal: AbortSignal,
) {
  const { account } = identityState.getState();
  requireTaskScope(account, role, stationId, signal);
  if (role !== "reviewer" || decision.tasks.some((task) => task.stationId !== stationId))
    throw new ApiError("当前站点或身份无法审核这批任务。", 403);
  if (decision.tasks.some((task) => task.status !== "submitted" || taskIssue(task)))
    throw new ApiError("待审任务资料已变化，请重新加载后重选。", 409);
  const items = decision.tasks.map(({ id, version, taskRevision }) => ({ id, version, taskRevision }));
  const result = await jsonRequest<{ tasks: (Task | null)[] } | null>(
    role,
    stationPath(stationId, "tasks/review"),
    signal,
    {
      method: "POST",
      body: { action: decision.action, note: note.trim(), items },
    },
  ).catch((error: unknown) => {
    if (error instanceof ApiError) {
      // A missing task also returns 404, with its row number and task ID.
      const missingRoute =
        error.status === 404 && ["资源不存在", "路径不存在", "请求失败（404）"].includes(error.message);
      if (missingRoute || [405, 501].includes(error.status)) {
        throw new ApiError("当前服务不支持批量审核，请关闭后逐单审核。", error.status);
      }
      if (error.status < 500 && error.status !== 408) throw error;
      throw new ApiError(`${error.message} 请重新加载后核对。`, 409);
    }
    throw new ApiError("未能确认批量审核结果，请重新加载后核对每张任务。", 409);
  });
  requireTaskScope(account, role, stationId, signal);
  const expectedStatus = decision.action === "return" ? "returned" : "archived";
  if (
    !Array.isArray(result?.tasks) ||
    result.tasks.length !== items.length ||
    !result.tasks.every(
      (task, index): task is Task =>
        task?.stationId === stationId &&
        task.id === items[index].id &&
        task.version === items[index].version + 1 &&
        samePeriod(decision.tasks[index], task) &&
        task.status === expectedStatus,
    )
  )
    throw new ApiError("返回的审核结果与确认清单不符，请重新加载后核对。", 409);
  for (const [index, task] of result.tasks.entries()) {
    const issue = taskIssue(task);
    if (issue) throw new ApiError(`审核可能已生效，但返回的${issue.reason}，请重新加载后核对。`, 409);
    if (!matchesTaskAction(decision.tasks[index], task, role, decision.action, note.trim()))
      throw new ApiError("返回的办理记录与确认清单不符，请重新加载后核对，勿重复审核。", 409);
    if (!retainsPhotos(decision.tasks[index], task))
      throw new ApiError(`任务 ${task.id} 的原有照片记录已变化，审核可能已生效，请重新加载核对，勿重复审核。`, 409);
  }
  return result.tasks;
}

export function BatchReview({ disabled, ...props }: ReviewProps & { disabled: boolean }) {
  const { tasks, excluded } = props;
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const { confirmDiscard, discardDialog } = useDiscardChanges(!!note, "将放弃本次批量审核意见，单笔修改不受影响。");
  const emptyReason = excluded ? `已排除待审任务（${excluded}）` : "当前筛选下没有待审任务";
  function close() {
    setNote("");
    setOpen(false);
  }
  const requestClose = () => confirmDiscard(close);
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : requestClose())}>
      <DialogTrigger asChild>
        <Button disabled={disabled || !tasks.length} title={tasks.length ? undefined : emptyReason}>
          <ListChecks />
          批量审核（{tasks.length}）
        </Button>
      </DialogTrigger>
      {open && (
        <ReviewPanel
          {...props}
          note={note}
          setNote={setNote}
          confirmDiscard={confirmDiscard}
          close={requestClose}
          saved={(changed) => {
            close();
            props.saved(changed);
          }}
        />
      )}
      {discardDialog}
    </Dialog>
  );
}

function ReviewRow({
  task,
  checked,
  disabled,
  toggle,
}: {
  task: Task;
  checked: boolean;
  disabled: boolean;
  toggle: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const photos = latestPhotos(task);
  return (
    <li className="space-y-2 p-3 has-checked:bg-blue-500/5">
      <div className="flex flex-wrap items-start gap-2">
        <label className="flex min-w-0 grow basis-56 items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-(--series-primary)"
            checked={checked}
            disabled={disabled}
            onChange={toggle}
          />
          <span className="space-y-1">
            <span className="block font-medium">{taskCaption(task)}</span>
            <span className="text-muted-foreground block text-xs">
              {task.id} · V{task.version} · <PlanPeriod task={task} />
            </span>
            <span className="text-muted-foreground block text-xs">
              工作计划 {task.workPlan?.trim() || "未记录"} · 执行周期 {task.cycle?.trim() || "未记录"}
            </span>
            <OriginalItemsNotice task={task} compact />
          </span>
        </label>
        <Button variant="outline" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "收起记录" : "查看记录与照片"}
        </Button>
      </div>
      <div className="text-muted-foreground space-y-1 pl-6 text-xs">
        <p>
          最新提交{task.answers?.length ? ` · 填报 ${task.answers.length} 项` : ""}
          {photos.length ? ` · 照片 ${photos.length} 张` : " · 未附照片"}
        </p>
        {task.result && <p className="line-clamp-2 whitespace-pre-wrap">{task.result}</p>}
      </div>
      {expanded && (
        <div className="bg-background rounded-lg border">
          <Timeline task={task} />
        </div>
      )}
    </li>
  );
}

type PanelProps = ReviewProps & {
  note: string;
  setNote: (value: string) => void;
  confirmDiscard: (proceed: () => void) => void;
  close: () => void;
};

function ReviewPanel({
  tasks,
  preselected,
  excluded,
  reload,
  saved,
  dirtyCount,
  note,
  setNote,
  confirmDiscard,
  close,
}: PanelProps) {
  const { role, station } = useStation();
  const heading = useRef<HTMLHeadingElement>(null);
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState(
    () => new Map<string, string>(preselected ? tasks.map((task) => [task.id, taskVersionKey(task)]) : []),
  );
  const [decision, setDecision] = useState<Decision | null>(null);
  const { busy, failure, execute } = useOperation();
  const notice = note ? "请先提交或放弃批量审核意见后再切换。" : undefined;
  useScopeChangeNotice(busy ? "批量审核中，请等待结果后再切换。" : notice, { navigation: true });
  const discarded = [
    note && "本次批量审核意见",
    dirtyCount > 0 && `本页全部 ${dirtyCount} 张任务的未提交修改（包括筛选隐藏的任务）`,
  ].filter(Boolean);
  const { confirmDiscard: confirmReload, discardDialog } = useDiscardChanges(
    discarded.length > 0,
    `重新加载将放弃${discarded.join("及")}，无法恢复。`,
  );
  const keyword = query.trim().toLowerCase();
  const visible = tasks.filter((task) =>
    [taskCaption(task), task.id].some((value) => value.toLowerCase().includes(keyword)),
  );
  const selected = visible.filter((task) => checked.has(task.id));
  const unverifiedCount = decision?.tasks.filter(needsOriginalCheck).length ?? 0;
  const stale =
    role !== "reviewer" ||
    selected.length !== checked.size ||
    new Set(selected.map((task) => task.id)).size !== selected.length ||
    (decision !== null &&
      (decision.tasks.length !== checked.size ||
        decision.tasks.some((task) => checked.get(task.id) !== taskVersionKey(task) || taskIssue(task)))) ||
    selected.some(
      (task) =>
        task.stationId !== station.id ||
        task.status !== "submitted" ||
        taskVersionKey(task) !== checked.get(task.id) ||
        taskIssue(task),
    );
  const selectionChanged = useRef(stale);
  useLayoutEffect(() => {
    selectionChanged.current = stale;
  }, [stale]);
  const canSelectAll = !stale && visible.length > checked.size && visible.length <= reviewLimit;
  const canReview = !stale && selected.length > 0 && selected.length <= reviewLimit;
  const returning = decision?.action === "return";
  const actionName = returning ? "退回" : "归档";
  const length = Array.from(note.trim()).length;
  const invalid = length > 1000 || (returning && !length);

  function changeStep(next: Decision | null) {
    setDecision(next);
    setNote("");
    heading.current?.focus({ preventScroll: true });
  }

  function toggle(task: Task) {
    setChecked((current) => {
      const next = new Map(current);
      if (next.has(task.id)) next.delete(task.id);
      else if (next.size < reviewLimit) next.set(task.id, taskVersionKey(task));
      return next;
    });
  }

  function confirm() {
    if (!decision || !canReview || invalid || busy || failure) return;
    void execute(
      async (signal) => {
        const result = await reviewTasks(role, station.id, decision, note, signal);
        if (selectionChanged.current) throw new ApiError("待审任务已变化，请重新加载核对，勿重复审核。", 409);
        return result;
      },
      (changed) => {
        toast.success(`已${actionName} ${decision.tasks.length} 张巡检任务`);
        saved(changed);
      },
    );
  }

  return (
    <DialogContent
      showCloseButton={!busy}
      onPointerDownOutside={(event) => event.preventDefault()}
      onEscapeKeyDown={(event) => {
        if (busy) event.preventDefault();
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        heading.current?.focus({ preventScroll: true });
      }}
      className={cn(
        "max-h-[92dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden overscroll-contain [overflow-wrap:anywhere] sm:max-w-2xl",
        !decision && "h-[min(88dvh,46rem)]",
      )}
    >
      <DialogHeader>
        <DialogTitle ref={heading} tabIndex={-1} className="pr-7 leading-snug outline-none">
          {decision ? `确认批量${actionName} ${decision.tasks.length} 张任务` : "批量审核巡检任务"}
        </DialogTitle>
        <DialogDescription>
          {station.name} ·{" "}
          {decision ? (
            <>
              {returning ? "运行员须按退回意见补充后重新提交。" : "归档后任务将只读。"}
              意见将写入每张任务。任一任务未通过校验，整批不生效。
              {unverifiedCount > 0 && (
                <span className="mt-1 block text-amber-800 dark:text-amber-300">
                  有 {unverifiedCount} 张任务缺少派单核对依据，请先对照原派单确认项目是否齐全。
                </span>
              )}
            </>
          ) : (
            <>
              可审 {tasks.length} 张{keyword && `，当前匹配 ${visible.length} 张`}。
              {excluded && `已排除待审任务（${excluded}）。`}
              请逐张核对，修改筛选将清空勾选。
            </>
          )}
        </DialogDescription>
        {!decision && (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              className="min-w-0 flex-1 basis-36"
              aria-label="筛选待审任务"
              placeholder="名称、年度、第几次或编号"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setChecked(new Map());
              }}
            />
            <span role="status" className="text-sm tabular-nums">
              已选 {checked.size} / {reviewLimit}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={!canSelectAll}
              aria-label="全选当前筛选的可审任务"
              onClick={() => setChecked(new Map(visible.map((task) => [task.id, taskVersionKey(task)])))}
            >
              全选
            </Button>
            <Button variant="ghost" size="sm" disabled={!checked.size} onClick={() => setChecked(new Map())}>
              清空
            </Button>
          </div>
        )}
        {!decision && visible.length > reviewLimit && checked.size < reviewLimit && (
          <p className="text-muted-foreground text-xs">
            匹配 {visible.length} 张任务，每批最多 {reviewLimit} 张。请逐张勾选或缩小筛选范围后全选。
          </p>
        )}
        {!decision && checked.size === reviewLimit && (
          <p className="text-muted-foreground text-xs">已选满 {reviewLimit} 张，取消勾选后可更换任务。</p>
        )}
        <Failure
          failure={stale ? { message: "待审任务已变更，请重新加载后重选。", conflict: true } : failure}
          onRefresh={() => confirmReload(reload)}
        />
      </DialogHeader>
      <section
        aria-label="待审任务列表"
        hidden={decision !== null}
        className="min-h-0 [scrollbar-gutter:stable] overflow-y-auto overscroll-contain rounded-lg border"
      >
        {visible.length ? (
          <ul className="divide-y">
            {visible.map((task) => (
              <ReviewRow
                key={task.id}
                task={task}
                checked={checked.has(task.id)}
                disabled={checked.size === reviewLimit && !checked.has(task.id)}
                toggle={() => toggle(task)}
              />
            ))}
          </ul>
        ) : (
          <Empty>当前筛选下没有待审任务</Empty>
        )}
      </section>
      {decision && (
        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-1">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="batch-note">{returning ? "退回意见（必填）" : "归档意见（选填）"}</Label>
              <span className="text-muted-foreground text-xs tabular-nums">{length} / 1000</span>
            </div>
            <Textarea
              id="batch-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              disabled={busy}
              readOnly={!!failure}
              required={returning}
              aria-invalid={invalid}
            />
            {invalid && (
              <p className="text-destructive text-xs">{length ? "审核意见最多 1000 字。" : "请填写退回意见。"}</p>
            )}
          </div>
          <ol className="divide-y rounded-lg border">
            {decision.tasks.map((task, index) => (
              <li key={task.id} className="flex items-start gap-3 p-2.5">
                <span className="text-muted-foreground w-5 shrink-0 text-right tabular-nums">{index + 1}</span>
                <div>
                  <p className="font-medium">
                    {task.id} · V{task.version}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {taskCaption(task)} · <PlanPeriod task={task} />
                  </p>
                  <OriginalItemsNotice task={task} compact />
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
      <DialogFooter className="flex-row flex-wrap justify-end">
        {decision ? (
          <>
            {failure ? (
              <Button variant="outline" onClick={close}>
                关闭
              </Button>
            ) : (
              <Button variant="outline" disabled={busy} onClick={() => confirmDiscard(() => changeStep(null))}>
                返回重选
              </Button>
            )}
            <Button disabled={busy || !!failure || !canReview || invalid} onClick={confirm}>
              {busy ? "正在审核…" : `确认${actionName}`}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={close}>
              取消
            </Button>
            <Button
              variant="outline"
              disabled={!canReview}
              onClick={() => changeStep({ action: "return", tasks: selected })}
            >
              <CornerUpLeft className="hidden sm:block" />
              批量退回
            </Button>
            <Button disabled={!canReview} onClick={() => changeStep({ action: "archive", tasks: selected })}>
              <Archive className="hidden sm:block" />
              批量归档
            </Button>
          </>
        )}
      </DialogFooter>
      {discardDialog}
    </DialogContent>
  );
}
