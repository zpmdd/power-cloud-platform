import { useLayoutEffect, useRef, useState } from "react";

import { CornerUpLeft, History, LoaderCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError } from "@/lib/api";
import { allowedActions, roles, timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { useDialogSteps } from "./dialog-focus";
import {
  changeTask,
  collectResults,
  type Decision,
  hasTaskFlow,
  hasTaskHistory,
  type Item,
  type ProductionTask,
  productionStatus,
  productionStatusNames,
  projectName,
  type Results,
  readItem,
  revisionIssue,
  taskPath,
} from "./production";
import { photoIssue } from "./production-photos";
import { SubmissionPhotos } from "./production-photos-view";
import { retainsTask, type TaskChange, taskItemIssue, validFrozenItems, validSubmission } from "./task-items";
import type { ExecutionOrigin } from "./task-origin";

const actionNames = {
  assign: "下达任务",
  reschedule: "调整计划",
  withdraw: "原号已撤派",
  submit: "提交结果审核",
  return: "退回补充",
  archive: "审核归档",
};

function ItemField({
  item,
  value,
  change,
  disabled,
}: {
  item: Item;
  value: string;
  change: (value: string) => void;
  disabled: boolean;
}) {
  const id = `production-item-${item.id}`;
  const invalid = Boolean(value) && readItem(item, value) === undefined;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{item.label}</Label>
      {item.type === "text" && (
        <>
          <Textarea
            id={id}
            value={value}
            readOnly={disabled}
            aria-invalid={invalid}
            required
            maxLength={2000}
            placeholder="填写执行结果，最多 1,000 字"
            onChange={(event) => change(event.target.value)}
          />
          {invalid && (
            <p role="alert" className="text-destructive text-sm">
              请填写非空结果，最多 1,000 字。
            </p>
          )}
        </>
      )}
      {item.type === "integer" && (
        <>
          <Input
            id={id}
            inputMode="numeric"
            value={value}
            readOnly={disabled}
            required
            aria-invalid={invalid}
            placeholder={`${item.min} 至 ${item.max} 的整数`}
            onChange={(event) => change(event.target.value)}
          />
          {invalid && (
            <p role="alert" className="text-destructive text-sm">
              请输入 {item.min} 至 {item.max} 的整数。
            </p>
          )}
        </>
      )}
      {item.type === "choice" && (
        <Select value={value} onValueChange={change} disabled={disabled} required>
          <SelectTrigger
            id={id}
            className="w-full min-w-0 text-left wrap-anywhere whitespace-normal data-[size=default]:h-auto data-[size=default]:min-h-8 *:data-[slot=select-value]:line-clamp-none"
          >
            <SelectValue placeholder="请选择" />
          </SelectTrigger>
          <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
            {item.options.map((option) => (
              <SelectItem key={option} value={option} className="wrap-anywhere whitespace-normal">
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

export function ExecutionItems({
  items,
  input,
  disabled,
  change,
}: {
  items: Item[];
  input: Record<string, string>;
  disabled: boolean;
  change: (id: string, value: string) => void;
}) {
  if (!items.length) return null;
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="mb-2 font-medium">{items.length === 1 ? "执行项（必填）" : "执行项（全部必填）"}</legend>
      {items.map((item) => (
        <ItemField
          key={item.id}
          item={item}
          disabled={disabled}
          value={input[item.id]}
          change={(value) => change(item.id, value)}
        />
      ))}
    </fieldset>
  );
}

export function Report({ items, values, note }: { items: Item[]; values: Results; note: string }) {
  const duplicate = items.length === 1 && items[0].type === "text" && values[items[0].id] === note;
  return (
    <dl className="space-y-1.5 leading-relaxed [overflow-wrap:anywhere]">
      {items.map((item) => (
        <div key={item.id} className="flex flex-wrap gap-x-3">
          <dt className="text-muted-foreground">{item.label}</dt>
          <dd className="min-w-0 whitespace-pre-wrap">{Object.hasOwn(values, item.id) ? values[item.id] : "未填报"}</dd>
        </div>
      ))}
      {note && !duplicate && (
        <div className="space-y-1">
          <dt className="text-muted-foreground">结果说明</dt>
          <dd className="whitespace-pre-wrap">{note}</dd>
        </div>
      )}
    </dl>
  );
}

function HistoryList({
  task,
  expanded,
  disabled,
  block,
}: {
  task: ProductionTask;
  expanded: boolean;
  disabled: boolean;
  block: (key: string, blocked: boolean) => void;
}) {
  const { station, role } = useStation();
  const submissions = task.history.filter((event) => event.action === "submit");
  const unavailable = !!photoIssue(task);
  let round = 0;
  return (
    <details open={expanded} className="min-w-0 border-t pt-3">
      <summary className="cursor-pointer text-sm font-medium">
        <History className="mr-1 inline size-3.5" />
        流转记录（{task.history.length}）<span className="text-muted-foreground text-xs font-normal">东八区</span>
      </summary>
      <ol className="mt-3 space-y-3">
        {task.history.map((entry, index) => {
          const version = task.version - (task.history.length - index - 1);
          if (entry.action === "submit") round++;
          const label = entry.action === "submit" && round > 1 ? "重新提交" : actionNames[entry.action];
          return (
            <li key={version} className="min-w-0 space-y-1 border-l-2 pl-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-medium">{label}</span>
                <span className="text-muted-foreground text-xs">
                  V{version} · {roles[entry.role].name}
                </span>
                <time dateTime={entry.at} className="text-muted-foreground text-xs tabular-nums sm:ml-auto">
                  {timestamp(entry.at)}
                </time>
              </div>
              {entry.action === "assign" && task.originalSchedule && (
                <p>
                  首次计划　{task.originalSchedule.startDate} 至 {task.originalSchedule.endDate}
                </p>
              )}
              {entry.action === "withdraw" && (
                <p>
                  撤派前计划　{entry.before.startDate} 至 {entry.before.endDate}
                </p>
              )}
              {entry.action === "reschedule" && (
                <div className="space-y-1 text-sm tabular-nums">
                  <p className="text-muted-foreground">
                    原计划　{entry.before.startDate} 至 {entry.before.endDate}
                  </p>
                  <p>
                    调整后　{entry.after.startDate} 至 {entry.after.endDate}
                  </p>
                </div>
              )}
              {entry.action === "submit" &&
                (entry.itemResults && validSubmission(task.items, entry.itemResults, entry.note) ? (
                  <Report items={task.items} values={entry.itemResults} note={entry.note} />
                ) : (
                  <p className="text-destructive">本轮说明或执行项答案无法核实。</p>
                ))}
              {entry.action !== "submit" && typeof entry.note === "string" && entry.note && (
                <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">
                  {entry.action === "withdraw" && "撤派原因　"}
                  {entry.action === "reschedule" && "调期原因　"}
                  {entry.note}
                </p>
              )}
              {entry.action === "submit" && (
                <SubmissionPhotos
                  task={task}
                  stationId={station.id}
                  role={role}
                  version={version}
                  round={round}
                  previous={submissions[round - 2]?.photos}
                  disabled={disabled}
                  unavailable={unavailable}
                  block={block}
                />
              )}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

type Props = {
  task: ProductionTask;
  origin?: ExecutionOrigin;
  readOnly: boolean;
  stale?: boolean;
  close: () => void;
  refresh: () => void;
  saved: (task: ProductionTask) => void;
};

type FormOptions = Pick<Props, "close" | "refresh" | "stale"> & {
  dirty: boolean;
  label: string;
};

export function useTaskForm({ dirty, label, close, refresh, stale = false }: FormOptions) {
  const { busy, failure, execute } = useOperation();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const changed = useRef(stale);
  useLayoutEffect(() => {
    changed.current = stale;
  }, [stale]);
  const reload = stale || unconfirmed || Boolean(failure?.conflict);
  const blocked = busy || reload;
  let notice = dirty ? `${label}尚未保存，请先完成当前操作或放弃修改。` : undefined;
  if (busy) notice = "工单正在保存，请稍候。";
  if (unconfirmed) notice = "工单保存结果尚未确认，请先重新加载核对。";
  useScopeChangeNotice(notice, { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty || unconfirmed,
    unconfirmed
      ? "操作可能已保存。继续将清除当前输入并重新加载，请核对工单及流转记录，勿重复提交。"
      : `继续将丢失尚未保存的${label}。`,
  );

  function submit<T>(write: (signal: AbortSignal) => Promise<T>, saved: (value: T) => void) {
    if (blocked) return;
    void execute(async (signal) => {
      try {
        const result = await write(signal);
        if (changed.current) throw new ApiError("所选工单已变化，请重新核对。", 502);
        return result;
      } catch (error) {
        // A lost response does not establish whether the versioned write committed.
        if (!signal.aborted && (!(error instanceof ApiError) || error.status === 408 || error.status >= 500)) {
          setUnconfirmed(true);
        }
        throw error;
      }
    }, saved);
  }

  function requestClose() {
    if (!busy) confirmDiscard(reload ? refresh : close);
  }

  let problem = failure;
  if (stale) problem = { message: "所选工单已变化，请重新加载后重选。", conflict: true };
  if (unconfirmed)
    problem = { message: "未收到有效回执，操作可能已保存。请重新加载核对，勿重复提交。", conflict: true };
  const error = <Failure failure={problem} onRefresh={busy ? undefined : () => confirmDiscard(refresh)} />;
  return { busy, blocked, reload, submit, requestClose, error, discardDialog };
}

export function checkTaskReceipt(
  task: ProductionTask,
  updated: ProductionTask | undefined,
  change: TaskChange | TaskChange["action"],
) {
  if (
    !updated ||
    updated.stationId !== task.stationId ||
    updated.id !== task.id ||
    updated.version !== task.version + 1 ||
    !hasTaskHistory(task) ||
    !hasTaskHistory(updated) ||
    !retainsTask(task, updated, change) ||
    // 后台填报走无图入口，本轮不能凭空出现新的附图。
    updated.history.at(-1)?.photos !== undefined
  )
    throw new ApiError("工单回执与提交内容不符。", 502);
  return updated;
}

export function TaskDialog({
  task,
  origin,
  readOnly,
  close,
  refresh,
  saved,
  stale,
  fromRecord,
}: Props & { fromRecord?: boolean }) {
  const { role, station } = useStation();
  const dialogSteps = useDialogSteps();
  const wrongStation = task.stationId !== station.id;
  const detail = useResource<ProductionTask>(
    role,
    wrongStation || fromRecord ? null : `${taskPath(station.id)}/${encodeURIComponent(task.id)}`,
    `${task.version}:${revisionIssue(task) ?? task.taskRevision ?? ""}`,
  );
  const current = fromRecord ? task : detail.data;
  const mismatch = wrongStation || (current && (current.stationId !== station.id || current.id !== task.id));
  if (!current || mismatch)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent {...dialogSteps}>
          <DialogHeader>
            <DialogTitle tabIndex={-1}>生产任务详情</DialogTitle>
            <DialogDescription>{task.title}</DialogDescription>
          </DialogHeader>
          <Pending
            error={mismatch ? "工单编号或站点与所选记录不符，请重新加载。" : detail.error}
            reload={wrongStation ? refresh : detail.reload}
          />
        </DialogContent>
      </Dialog>
    );
  const complete = hasTaskHistory(current);
  const changed =
    current.version !== task.version ||
    productionStatus(current) !== productionStatus(task) ||
    complete !== hasTaskHistory(task) ||
    (complete && !retainsTask(task, current));
  return (
    <TaskContent
      dialogSteps={dialogSteps}
      key={`${station.id}:${role}:${current.id}:${current.version}`}
      task={current}
      origin={changed || stale || !complete ? undefined : origin}
      stale={stale}
      readOnly={readOnly || !!fromRecord || changed || !complete || productionStatus(current) !== current.status}
      close={changed ? refresh : close}
      refresh={refresh}
      saved={saved}
      changed={changed}
    />
  );
}

export function ArchiveConfirmation({
  disabled,
  cancel,
  archive,
}: {
  disabled: boolean;
  cancel: () => void;
  archive: () => void;
}) {
  const warning = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    warning.current?.focus();
  }, []);

  return (
    <>
      <p
        ref={warning}
        tabIndex={-1}
        role="alert"
        className="focus-visible:outline-ring basis-full rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        归档后不能再退回。确认归档这条生产任务？
      </p>
      <Button type="button" variant="outline" onClick={cancel}>
        取消归档
      </Button>
      <Button type="button" disabled={disabled} onClick={archive}>
        确认归档
      </Button>
    </>
  );
}

function TaskContent({
  dialogSteps,
  task,
  origin,
  readOnly,
  close,
  refresh,
  saved,
  changed,
  stale,
}: Props & { changed: boolean; dialogSteps: ReturnType<typeof useDialogSteps> }) {
  const { role, station } = useStation();
  const status = productionStatus(task);
  const actions = readOnly ? [] : allowedActions(role, task.status);
  const editing = actions.includes("submit");
  const reviewing = actions.includes("archive");
  const editTitle = task.status === "returned" ? "重新填报" : "执行填报";
  const detailTitle = reviewing ? "结果审核" : "生产任务详情";
  const latest = status !== "withdrawalUnverified" && hasTaskFlow(task) ? task.history.at(-1) : undefined;
  const issue = photoIssue(task);
  const invalidRevision = revisionIssue(task);
  const invalidItems = taskItemIssue(task);
  const items = validFrozenItems(task.items) ? task.items : [];
  const hasPhotos = !!latest && task.history.some((entry) => entry.photos?.length);
  const reviewProgress = hasPhotos ? "正在核对原图并提交审核结果…" : "正在保存审核结果…";
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  function block(key: string, blocked: boolean) {
    setUnchecked((current) => {
      const next = new Set(current);
      if (blocked) next.add(key);
      else next.delete(key);
      return next;
    });
  }
  const photoBlocked = unchecked.size > 0;
  const [confirm, setConfirm] = useState(false);
  const archiveButton = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false);
  useLayoutEffect(() => {
    if (confirm || !cancelled.current) return;
    cancelled.current = false;
    archiveButton.current?.focus();
  }, [confirm]);
  const [initial] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (editing ? items : []).map((item) => [
        item.id,
        Object.hasOwn(task.itemResults, item.id) ? String(task.itemResults[item.id]) : "",
      ]),
    ),
  );
  const [input, setInput] = useState(initial);
  const initialNote = editing ? task.result : "";
  const [note, setNote] = useState(initialNote);
  const dirty = note !== initialNote || (editing && items.some(({ id }) => input[id] !== initial[id]));
  const form = useTaskForm({ dirty, label: editing ? "执行结果" : "结果审核意见", close, refresh, stale });
  const { busy, blocked } = form;
  const singleText =
    editing &&
    items.length === 1 &&
    items[0].type === "text" &&
    (!task.result || task.result === task.itemResults[items[0].id]);
  const results = editing ? collectResults(items, input) : undefined;
  const description = singleText ? input[items[0].id] : note;

  function send(decision: Decision) {
    if (blocked || photoBlocked || !actions.includes(decision.action)) return;
    if (decision.action !== "archive" && !decision.note.trim()) return;
    setConfirm(false);
    form.submit(
      async (signal) => checkTaskReceipt(task, await changeTask(signal, role, task, decision), decision),
      saved,
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) form.requestClose();
      }}
    >
      <DialogContent
        {...dialogSteps}
        showCloseButton={!busy}
        className="max-h-[90dvh] min-w-0 overflow-y-auto [overflow-wrap:anywhere] sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>
            {editing ? editTitle : detailTitle} · V{task.version}
          </DialogTitle>
          <DialogDescription>
            {station.name} · 项目部 {projectName(task)} · {productionStatusNames[status]}
            {readOnly && status === task.status && " · 只读"}
          </DialogDescription>
        </DialogHeader>
        <div className="bg-muted/60 space-y-1 rounded-lg p-3 text-sm [overflow-wrap:anywhere]">
          <p className="font-medium whitespace-pre-wrap">{task.title}</p>
          <p>
            {task.planName} · {task.planVersion ? `方案 V${task.planVersion}` : "方案版本未记录"} · {task.category} ·{" "}
            {task.cycle}
          </p>
          {task.description && <p className="whitespace-pre-wrap">方案说明　{task.description}</p>}
          {task.workTaskId && <p className="wrap-anywhere">方案内任务编号　{task.workTaskId}</p>}
          {task.workYear && <p>下达年度　{task.workYear}</p>}
          {task.dispatchRemark && <p className="whitespace-pre-wrap">下达备注　{task.dispatchRemark}</p>}
          <p className="tabular-nums">
            计划日期　{task.startDate} 至 {task.endDate}
          </p>
          <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">工单编号　{task.id}</p>
          {origin && (
            <p>
              执行前预审　审核通过 · 申请 V{origin.version} · <time dateTime={origin.at}>{timestamp(origin.at)}</time>
            </p>
          )}
          {task.approvalRequestId && (
            <p className="text-muted-foreground text-sm">预审申请　{task.approvalRequestId}</p>
          )}
        </div>
        {changed && (
          <p role="status" className="text-sm text-(--series-primary)">
            详情与列表的版本或记录不一致，仅可查看。关闭后将刷新列表。
          </p>
        )}
        {invalidRevision && (
          <p role="alert" className="text-destructive text-sm">
            {invalidRevision}，仅可查看，请刷新列表后核实。
          </p>
        )}
        {latest?.action === "return" && (
          <div className="space-y-1 rounded-lg bg-red-500/5 p-3 text-red-700 dark:text-red-300">
            <h3 className="flex items-center gap-1.5 font-medium">
              <CornerUpLeft className="size-4" />
              退回原因
            </h3>
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">
              {typeof latest.note === "string" ? latest.note : "退回原因无法显示"}
            </p>
          </div>
        )}
        {editing ? (
          <ExecutionItems
            items={items}
            input={input}
            disabled={blocked}
            change={(id, value) => setInput((old) => ({ ...old, [id]: value }))}
          />
        ) : (
          <>
            {invalidItems && (
              <p role="alert" className="text-destructive text-sm">
                {invalidItems}，仅可查看，请核实原单。
              </p>
            )}
            {!invalidItems && latest && <Report items={items} values={task.itemResults} note={task.result} />}
          </>
        )}
        {(reviewing || (editing && !singleText)) && (
          <div className="space-y-2">
            <Label htmlFor="production-note">{editing ? "结果说明（必填）" : "结果审核意见（退回必填）"}</Label>
            <Textarea
              id="production-note"
              className={confirm && !busy ? "disabled:text-foreground disabled:opacity-100" : undefined}
              required={editing}
              value={note}
              maxLength={1000}
              disabled={busy || confirm}
              readOnly={form.reload}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        )}
        {issue && (
          <p role="alert" className="text-destructive text-sm">
            {issue}工单仅可查看，请刷新列表后核实。
          </p>
        )}
        {hasPhotos && reviewing && <p className="text-muted-foreground text-sm">归档或退回前将核对全部原图。</p>}
        {hasPhotos && editing && <p className="text-muted-foreground text-sm">本次仅提交文字，历史附图保留。</p>}
        {latest ? (
          <HistoryList
            task={task}
            expanded={hasPhotos || !!issue || (!editing && !reviewing)}
            disabled={busy || confirm}
            block={block}
          />
        ) : (
          <p role="alert" className="text-destructive text-sm">
            {status === "withdrawalUnverified" ? "撤派原件未能核实，无法确认办理状态。" : "工单流转资料不完整，"}
            仅可查看。请刷新后核对。
          </p>
        )}
        {photoBlocked && (reviewing || editing) && (
          <p role="status" className="text-destructive text-sm">
            {Array.from(unchecked).join("、")} 原图尚未核实，请等待读取完成或重新核对。
          </p>
        )}
        {busy && (
          <p role="status" className="text-muted-foreground flex items-center gap-2 text-xs">
            <LoaderCircle className="size-4 motion-safe:animate-spin" />
            {editing ? "正在提交填报…" : reviewProgress}
          </p>
        )}
        {form.error}
        <DialogFooter>
          {confirm ? (
            <ArchiveConfirmation
              disabled={blocked || photoBlocked}
              cancel={() => {
                cancelled.current = true;
                setConfirm(false);
              }}
              archive={() => send({ action: "archive", note })}
            />
          ) : (
            <>
              <Button disabled={busy} variant="outline" onClick={form.requestClose}>
                {form.reload ? "关闭并刷新" : "关闭"}
              </Button>
              {editing && (
                <Button
                  disabled={!results || !description.trim() || blocked || photoBlocked}
                  onClick={() => {
                    if (results) send({ action: "submit", note: description, itemResults: results });
                  }}
                >
                  {task.status === "returned" ? "重新提交结果" : "提交结果审核"}
                </Button>
              )}
              {reviewing && (
                <>
                  <Button
                    disabled={blocked || photoBlocked || !note.trim()}
                    variant="outline"
                    onClick={() => send({ action: "return", note })}
                  >
                    退回补充
                  </Button>
                  <Button
                    ref={archiveButton}
                    type="button"
                    disabled={blocked || photoBlocked}
                    onClick={() => setConfirm(true)}
                  >
                    审核归档
                  </Button>
                </>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
      {form.discardDialog}
    </Dialog>
  );
}
