import { useRef, useState } from "react";

import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useOperation } from "@/hooks/use-resource";
import { ApiError } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { focusDialogTitle, useStepTitle } from "./dialog-focus";
import { checkDates, DispatchDates, sameDates } from "./dispatch-dates";
import { DispatchReceipt } from "./dispatch-receipt";
import {
  assignTask,
  type DispatchItem,
  datesFor,
  dispatch,
  type IndividualWork,
  type Item,
  type Plan,
  type ProductionTask,
  type Schedule,
  scheduleError,
  versionedPlans,
} from "./production";
import { ScheduleFields } from "./schedule-fields";

type Row = { key: number; plan: Plan; dates: Schedule; checked: boolean; extraFor?: number };
type Preview = { items: DispatchItem[]; tasks: ProductionTask[] };
type CreateProps = {
  plans: Plan[];
  currentProject?: string;
  refresh: () => void;
  issued: (tasks: ProductionTask[]) => void;
};

type Props = CreateProps & { close: () => void; initialSchedule?: Schedule } & (
    | { plan: Plan; batch: false; individual?: { project: string; work: IndividualWork; workTaskId?: string } }
    | { plan?: Plan; batch: true; individual?: never }
  );

export function CreateByPlanButton({
  plans,
  currentProject,
  refresh,
  issued,
  primary,
}: CreateProps & { primary?: boolean }) {
  const { role, station } = useStation();
  const [open, setOpen] = useState(false);
  const [receipt, setReceipt] = useState<ProductionTask[] | null>(null);
  const local = plans.filter((item) => item.stationId === station.id);
  if (role !== "operator" || !versionedPlans(local)) return null;
  const available = local.some((item) => item.items.length > 0);
  const close = () => setOpen(false);
  return (
    <>
      <Button
        type="button"
        variant={primary ? "default" : "outline"}
        disabled={!available}
        title={available ? undefined : "请先在本站维护含执行项的生产方案。"}
        onClick={() => setOpen(true)}
      >
        <Plus />
        按方案新建
      </Button>
      {receipt && (
        <DispatchReceipt
          tasks={receipt}
          done={() => {
            setReceipt(null);
            issued(receipt);
          }}
        />
      )}
      {open && (
        <DispatchDialog
          batch
          plans={local}
          currentProject={currentProject}
          close={close}
          refresh={() => {
            close();
            refresh();
          }}
          issued={(tasks) => {
            close();
            setReceipt(tasks);
          }}
        />
      )}
    </>
  );
}

export function DispatchDialog(props: Props) {
  const { role, station, month } = useStation();
  const { plan } = props;
  if (role !== "operator" || (plan && plan.stationId !== station.id)) return null;
  return <DispatchForm key={JSON.stringify([station.id, month, props.batch, plan?.id, plan?.version])} {...props} />;
}

export function removeDispatchDate(rows: Row[], row: Row, form: HTMLFormElement | null) {
  if (row.extraFor === undefined) return rows;
  // 先把焦点交回原行再卸载移除按钮。原行取消勾选后只剩选择框。
  const origin = form?.querySelector(`[data-dispatch-row="${row.extraFor}"]`);
  const target =
    origin?.querySelector<HTMLButtonElement>("button:enabled") ??
    origin?.querySelector<HTMLInputElement>('input[type="checkbox"]:enabled');
  target?.focus({ preventScroll: true });
  if (target && target.ownerDocument.activeElement === target)
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  return rows.filter((entry) => entry.key !== row.key);
}

function DispatchForm({
  plan,
  plans,
  currentProject,
  batch,
  close,
  refresh,
  issued,
  initialSchedule,
  individual,
}: Props) {
  const { role, station, month } = useStation();
  const { busy, failure, execute } = useOperation();
  const [initialDates] = useState(() => initialSchedule ?? datesFor(month));
  const [initialRows] = useState<Row[]>(() => {
    const others = batch ? plans.filter((item) => item.id !== plan?.id && item.stationId === station.id) : [];
    const ordered = plan ? [plan, ...others] : others;
    return ordered.map((item, key) => ({
      key,
      plan: item,
      dates: initialDates,
      checked: !!plan && key === 0 && !!item.items.length,
    }));
  });
  const [rows, setRows] = useState(initialRows);
  const nextKey = useRef(rows.length);
  const [commonDates, setCommonDates] = useState(initialDates);
  const [draft, setDraft] = useState<Schedule>();
  const [preview, setPreview] = useState<Preview>();
  const [retryId, setRetryId] = useState("");
  const legacy = !batch && plan.version === undefined;
  const blocked = busy || Boolean(failure?.conflict);
  const frozen = blocked || Boolean(retryId);
  const available = rows.filter((row) => row.plan.items.length);
  const selected = rows.filter((row) => row.checked);
  const all = selected.length > 0 && selected.length === available.length;
  const { duplicates, overlaps, invalid: invalidDates } = checkDates(selected);
  const project = preview ? preview.tasks[0].project : undefined;
  const mismatch = Boolean(project && currentProject && project !== currentProject);
  const invalid =
    !selected.length ||
    !!draft ||
    duplicates.size > 0 ||
    invalidDates.size > 0 ||
    mismatch ||
    selected.some(
      (row) => row.plan.stationId !== station.id || !row.plan.items.length || (batch && row.plan.version === undefined),
    );
  const needsPreview = batch && !preview;

  // 未勾选的行仍可恢复其日期，关闭时也要核对。返回修改不会丢失预览中的输入。
  const dirty =
    !!draft ||
    !sameDates(commonDates, initialDates) ||
    rows.length !== initialRows.length ||
    rows.some((row, i) => row.checked !== initialRows[i].checked || !sameDates(row.dates, initialDates));
  let message = "继续操作会丢失本次修改的任务选择和计划日期。";
  if (preview) message = "预览尚未下达。继续操作会丢失本次勾选和计划日期，不会生成工单。";
  if (retryId)
    message = legacy
      ? "下达结果尚未确认，旧版服务无法核对重复请求。请先核对本站工单，勿重复下达。"
      : "下达结果尚未确认。关闭后无法再重试原请求，请先核对本站工单，勿重复下达。";
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty || !!retryId || (busy && !needsPreview), message);
  let notice = dirty ? "请先完成生产任务下达或放弃修改。" : undefined;
  if (retryId) notice = "下达结果尚未确认，请先核对本站工单，勿重复下达。";
  if (busy) notice = "正在处理生产任务，请等待处理完成。";
  useScopeChangeNotice(notice, { month: true, navigation: true });

  function applyDates(dates: Schedule) {
    setRows((values) => values.map((row) => (row.checked ? { ...row, dates } : row)));
    setCommonDates(dates);
    setDraft(undefined);
  }

  function repeat(row: Row, index: number) {
    const extra = { ...row, key: nextKey.current++, dates: initialDates, extraFor: row.key };
    setRows([...rows.slice(0, index + 1), extra, ...rows.slice(index + 1)]);
  }

  function change(key: number, patch: Partial<Pick<Row, "dates" | "checked">>) {
    setRows(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function submit() {
    if (role !== "operator" || invalid || blocked || (legacy && retryId)) return;
    if (needsPreview) {
      const items = selected.flatMap(({ plan, dates }) =>
        plan.version === undefined ? [] : [{ planId: plan.id, planVersion: plan.version, ...dates }],
      );
      if (items.length !== selected.length) return;
      void execute(async (signal) => {
        const { tasks } = await dispatch(signal, role, station.id, items, { preview: true });
        if (
          tasks.some(
            (task) =>
              !Array.isArray(task.items) || !task.items.length || task.items.some((item: Item | null) => !item?.label),
          )
        )
          throw new ApiError("预览缺少执行项，请刷新后核对本站方案。", 409);
        return { items, tasks };
      }, setPreview);
      return;
    }

    void execute(async (signal) => {
      // Freeze a possibly committed request until we have its receipt or explicitly reload.
      const requestId = retryId || crypto.randomUUID();
      try {
        const tasks = preview
          ? (await dispatch(signal, role, station.id, preview.items, { preview: false, requestId, project })).tasks
          : [await assignTask(signal, role, rows[0].plan, rows[0].dates, requestId, individual)];
        if (tasks.some((task) => typeof task.id !== "string" || !task.id.trim()))
          throw new ApiError("下达回执缺少工单编号，请核对本站工单。", 502);
        return tasks;
      } catch (error) {
        if (!signal.aborted && (!(error instanceof ApiError) || error.status === 408 || error.status >= 500))
          setRetryId(requestId);
        throw error;
      }
    }, issued);
  }

  const titleRef = useStepTitle(!!preview);
  const batchTitle = plan ? "批量下达生产任务" : "按方案新建生产任务";
  const title = batch ? batchTitle : "下达生产任务";
  let submitLabel = needsPreview ? "预览下达" : "确认下达";
  if (preview) submitLabel = `确认下达 ${preview.tasks.length} 条`;
  if (retryId) submitLabel = "重试原请求";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && !retryId) confirmDiscard(close);
      }}
    >
      <DialogContent
        onOpenAutoFocus={focusDialogTitle}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-xl"
        showCloseButton={!busy && !retryId}
      >
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {preview ? "核对待下达任务" : title}
          </DialogTitle>
          <DialogDescription>确认后直接下达，不经执行前预审，不自动排期。</DialogDescription>
        </DialogHeader>
        <form
          id="production-dispatch"
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="bg-muted/60 space-y-1 rounded-lg p-3 text-sm [overflow-wrap:anywhere]">
            <p>
              电站　{station.name} · {station.id}
            </p>
            <p>所属项目部　{currentProject ?? project ?? "本站档案暂未提供"}</p>
            {preview && !project && <p className="text-muted-foreground text-xs">当前服务的预览未记录项目部。</p>}
            {preview && (
              <p className="font-medium">
                本次直接下达 {preview.tasks.length} 条任务，涉及{" "}
                {new Set(preview.items.map((item) => item.planId)).size} 个方案
              </p>
            )}
          </div>
          {mismatch && (
            <Failure
              failure={{ message: "预览的项目部与本站档案不符，请刷新后核对。", conflict: true }}
              onRefresh={() => confirmDiscard(refresh)}
            />
          )}
          {preview ? (
            <ol aria-label="全部待下达任务" className="divide-y">
              {preview.tasks.map((task, index) => (
                <li key={task.id} className="space-y-1 py-3 wrap-anywhere first:pt-0 last:pb-0">
                  <p className="font-medium">
                    {index + 1}. {task.title}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    方案编号　{task.planId} · V{task.planVersion}
                  </p>
                  {task.description && (
                    <p className="text-muted-foreground text-xs whitespace-pre-wrap">方案说明　{task.description}</p>
                  )}
                  <p className="tabular-nums">
                    {task.startDate} 至 {task.endDate}
                  </p>
                  <p className="text-muted-foreground text-sm">
                    {task.planName} · {task.category} · {task.cycle} · {task.items.map((item) => item.label).join("、")}
                  </p>
                  {overlaps.has(selected[index].key) && (
                    <p className="text-muted-foreground text-sm">同一方案的日期有重叠，将分别生成工单。</p>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <>
              {batch && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                  <span role="status" className="text-sm font-medium tabular-nums">
                    电站任务 · 已选 {selected.length} / {available.length} 条{!selected.length && "（至少选一条）"}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={frozen || !available.length}
                    onClick={() => setRows(rows.map((row) => ({ ...row, checked: !all && !!row.plan.items.length })))}
                  >
                    {all ? "取消全选" : "全选本站任务"}
                  </Button>
                </div>
              )}
              {batch && (
                <DispatchDates
                  last={commonDates}
                  count={selected.length}
                  disabled={frozen}
                  draft={draft}
                  change={setDraft}
                  apply={applyDates}
                />
              )}
              {rows.map((row, index) => (
                <fieldset
                  className="min-w-0 space-y-2 not-last-of-type:border-b not-last-of-type:pb-3"
                  key={row.key}
                  disabled={frozen}
                >
                  <div
                    data-dispatch-row={batch ? row.key : undefined}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    {batch ? (
                      <label className="flex min-w-0 items-center gap-2 font-medium [overflow-wrap:anywhere]">
                        <input
                          type="checkbox"
                          className="accent-primary size-4 shrink-0"
                          aria-label={`选择第 ${index + 1} 条任务 ${row.plan.name} · ${row.plan.title}`}
                          disabled={frozen || !row.plan.items.length}
                          checked={row.checked}
                          onChange={(event) => change(row.key, { checked: event.target.checked })}
                        />
                        {index + 1}. {row.plan.name}
                      </label>
                    ) : (
                      <span className="font-medium [overflow-wrap:anywhere]">{row.plan.name}</span>
                    )}
                    {batch && row.extraFor !== undefined && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`移除第 ${index + 1} 条任务`}
                        onClick={(event) => setRows(removeDispatchDate(rows, row, event.currentTarget.form))}
                      >
                        移除
                      </Button>
                    )}
                    {batch && row.checked && row.extraFor === undefined && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => repeat(row, index)}>
                        另加日期
                      </Button>
                    )}
                  </div>
                  <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
                    {row.plan.title} · {row.plan.cycle} · {row.plan.items.length} 个执行项
                    {row.plan.version && ` · V${row.plan.version}`}
                  </p>
                  {batch && (
                    <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
                      方案编号　{row.plan.id} ·{" "}
                      {row.plan.months.length === 12 ? "每月" : `${row.plan.months.join("、")} 月`}可开始
                    </p>
                  )}
                  {!row.plan.items.length && <p className="text-destructive text-sm">方案缺少执行项，暂不能下达。</p>}
                  {row.checked && row.plan.description && (
                    <p className="text-muted-foreground text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">
                      方案说明　{row.plan.description}
                    </p>
                  )}
                  {individual && (
                    <div className="space-y-1 text-sm [overflow-wrap:anywhere]">
                      <p>
                        {individual.project !== currentProject && `${individual.project} · `}
                        {individual.work.year} 年度 · {individual.work.category}
                      </p>
                      {individual.workTaskId && <p>方案内任务编号　{individual.workTaskId}</p>}
                      {individual.work.remark && <p className="whitespace-pre-wrap">备注　{individual.work.remark}</p>}
                      <ol className="list-inside list-decimal">
                        {row.plan.items.map((item) => (
                          <li key={item.id}>{item.label}</li>
                        ))}
                      </ol>
                    </div>
                  )}
                  {row.checked && (
                    <ScheduleFields
                      work={!!individual}
                      value={row.dates}
                      disabled={frozen || !!individual}
                      months={row.plan.months}
                      change={(dates) => change(row.key, { dates })}
                    />
                  )}
                  {invalidDates.has(row.key) && !scheduleError(row.dates, row.plan.months) && (
                    <p role="alert" className="text-destructive text-sm">
                      请填写有效日期，年份限 1000 至 9999。
                    </p>
                  )}
                  {duplicates.has(row.key) && (
                    <p role="alert" className="text-destructive text-sm">
                      同一方案的起止日期重复，请调整日期或取消勾选。
                    </p>
                  )}
                  {overlaps.has(row.key) && !duplicates.has(row.key) && (
                    <p className="text-muted-foreground text-sm">同一方案的日期有重叠，将分别生成工单。</p>
                  )}
                </fieldset>
              ))}
            </>
          )}
          <Failure failure={failure} onRefresh={() => confirmDiscard(refresh)} />
          {retryId && (
            <p role="alert" className="text-sm">
              {legacy
                ? "当前服务无法核对重复请求，请先刷新并检查工单。"
                : "下达结果尚未确认。重试会沿用本次请求，关闭后请先核对工单再另行下达。"}
            </p>
          )}
        </form>
        <DialogFooter>
          {preview && !retryId && (
            <Button variant="ghost" className="sm:mr-auto" disabled={blocked} onClick={() => setPreview(undefined)}>
              返回修改
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={() => confirmDiscard(retryId ? refresh : close)}>
            {retryId ? "关闭并刷新" : "取消"}
          </Button>
          {!(legacy && retryId) && (
            <Button form="production-dispatch" type="submit" disabled={blocked || invalid}>
              {busy ? "正在处理…" : submitLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
