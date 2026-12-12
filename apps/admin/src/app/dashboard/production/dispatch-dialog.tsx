import { useRef, useState } from "react";

import { Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { ApiError } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import {
  assignTask,
  type DispatchItem,
  datesFor,
  dispatch,
  type Plan,
  type ProductionTask,
  type Schedule,
  scheduleError,
} from "./production";
import { ScheduleFields } from "./schedule-fields";

type Row = { key: number; plan: Plan; dates: Schedule };
type Preview = { items: DispatchItem[]; tasks: ProductionTask[] };
type Props = {
  plan: Plan;
  plans: Plan[];
  batch: boolean;
  close: () => void;
  refresh: () => void;
  issued: (tasks: ProductionTask[]) => void;
};

export function DispatchDialog({ plan, plans, batch, close, refresh, issued }: Props) {
  const { role, station, month } = useStation();
  const { busy, failure, execute } = useOperation();
  const [rows, setRows] = useState<Row[]>(() => [{ key: 1, plan, dates: datesFor(month) }]);
  const nextKey = useRef(2);
  const [preview, setPreview] = useState<Preview>();
  const [retryId, setRetryId] = useState("");
  const legacy = plan.version === undefined;
  const blocked = busy || Boolean(failure?.conflict);
  const frozen = blocked || Boolean(retryId);
  const missing = plans.filter((item) => !rows.some((row) => row.plan.id === item.id));
  const duplicate =
    new Set(rows.map(({ plan, dates }) => [plan.id, dates.startDate, dates.endDate].join("/"))).size !== rows.length;
  const invalid = duplicate || rows.some((row) => !row.plan.items.length || scheduleError(row.dates, row.plan.months));
  const needsPreview = batch && !preview;

  function add(entries: Plan[]) {
    const added = entries.map((item) => ({ key: nextKey.current++, plan: item, dates: datesFor(month) }));
    setRows([...rows, ...added]);
  }

  function change(key: number, patch: Partial<Pick<Row, "dates" | "plan">>) {
    setRows(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function submit() {
    if (role !== "operator" || invalid || blocked || (legacy && retryId)) return;
    if (needsPreview) {
      const items = rows.flatMap(({ plan, dates }) =>
        plan.version === undefined ? [] : [{ planId: plan.id, planVersion: plan.version, ...dates }],
      );
      if (items.length !== rows.length) return;
      void execute(
        (signal) => dispatch(signal, role, station.id, items, { preview: true }),
        ({ tasks }) => setPreview({ items, tasks }),
      );
      return;
    }

    void execute(async (signal) => {
      // Freeze a possibly committed request until we have its receipt or explicitly reload.
      const requestId = retryId || crypto.randomUUID();
      try {
        if (preview)
          return (await dispatch(signal, role, station.id, preview.items, { preview: false, requestId })).tasks;
        return [await assignTask(signal, role, plan, rows[0].dates, requestId)];
      } catch (error) {
        if (!signal.aborted && (!(error instanceof ApiError) || error.status === 408 || error.status >= 500))
          setRetryId(requestId);
        throw error;
      }
    }, issued);
  }

  let submitLabel = needsPreview ? "预览下达" : "确认下达";
  if (preview) submitLabel = `确认下达 ${preview.tasks.length} 条`;
  if (retryId) submitLabel = "重试原请求";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && !retryId) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl" showCloseButton={!busy && !retryId}>
        <DialogHeader>
          <DialogTitle>{batch ? "批量下达生产任务" : "下达生产任务"}</DialogTitle>
          <DialogDescription>
            {station.name} · 直接下达，不走可选执行前预审。{preview ? "确认后才创建工单。" : "不自动排期。"}
          </DialogDescription>
        </DialogHeader>
        <form
          id="production-dispatch"
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {preview ? (
            <ol className="divide-y border-y">
              {preview.tasks.map((task) => (
                <li key={task.id} className="space-y-1 py-3 [overflow-wrap:anywhere]">
                  <p className="font-medium">{task.title}</p>
                  {task.description && (
                    <p className="text-muted-foreground text-xs whitespace-pre-wrap">方案说明　{task.description}</p>
                  )}
                  <p className="tabular-nums">
                    {task.startDate} 至 {task.endDate}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {task.planName} · V{task.planVersion} · {task.items.map((item) => item.label).join("、")}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            <>
              {rows.map((row, index) => (
                <fieldset className="min-w-0 space-y-3 border-b pb-4" key={row.key} disabled={frozen}>
                  <div className="flex items-center gap-2">
                    {batch ? (
                      <>
                        <span className="text-muted-foreground text-xs tabular-nums">{index + 1}</span>
                        <Select
                          disabled={frozen}
                          value={row.plan.id}
                          onValueChange={(id) => {
                            const match = plans.find((item) => item.id === id);
                            if (match) change(row.key, { plan: match });
                          }}
                        >
                          <SelectTrigger className="min-w-0 flex-1" aria-label={`第 ${index + 1} 条生产方案`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
                            {plans.map((item) => (
                              <SelectItem key={item.id} value={item.id} className="[overflow-wrap:anywhere]">
                                {item.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={rows.length === 1 || frozen}
                          aria-label={`移除第 ${index + 1} 条`}
                          onClick={() => setRows(rows.filter((entry) => entry.key !== row.key))}
                        >
                          <Trash2 />
                        </Button>
                      </>
                    ) : (
                      <span className="font-medium [overflow-wrap:anywhere]">{plan.name}</span>
                    )}
                  </div>
                  <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                    {row.plan.title} · {row.plan.items.length} 个执行项{row.plan.version && ` · V${row.plan.version}`}
                  </p>
                  {row.plan.description && (
                    <p className="text-muted-foreground text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">
                      方案说明　{row.plan.description}
                    </p>
                  )}
                  {!row.plan.items.length && (
                    <p role="alert" className="text-destructive text-xs">
                      方案缺少执行项，请选择其他方案。
                    </p>
                  )}
                  <ScheduleFields
                    value={row.dates}
                    disabled={frozen}
                    months={row.plan.months}
                    change={(dates) => change(row.key, { dates })}
                  />
                </fieldset>
              ))}
              {batch && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={frozen}
                    onClick={() => add([missing[0] ?? plan])}
                  >
                    <Plus />
                    添加任务
                  </Button>
                  {missing.length > 0 && (
                    <Button type="button" variant="ghost" size="sm" disabled={frozen} onClick={() => add(missing)}>
                      加入其余 {missing.length} 个方案
                    </Button>
                  )}
                </div>
              )}
              {duplicate && (
                <p role="alert" className="text-destructive text-xs">
                  同一方案的起止日期重复，请调整日期或移除重复行。
                </p>
              )}
            </>
          )}
          <Failure failure={failure} onRefresh={refresh} />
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
          <Button variant="outline" disabled={busy} onClick={retryId ? refresh : close}>
            {retryId ? "关闭并刷新" : "取消"}
          </Button>
          {!(legacy && retryId) && (
            <Button form="production-dispatch" type="submit" disabled={blocked || invalid}>
              {busy ? "正在处理…" : submitLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
