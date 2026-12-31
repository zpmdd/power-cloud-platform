import { type RefObject, useEffect, useRef, useState } from "react";

import { Download, FileUp } from "lucide-react";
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
import { useOperation } from "@/hooks/use-resource";
import { ApiError } from "@/lib/api";
import { statusNames, timestamp } from "@/lib/power";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { useWorkspace } from "../_components/workspace/workspace";
import { taskYear } from "../tasks/_components/work-task";
import { type CheckedImport, confirmImport, downloadTemplate, type ImportReport, previewImport } from "./import-data";
import { type PlannedTask, periodLabel } from "./plan-dates";
import { type ReceiptState, readReceipts } from "./receipt-status";

const repeatWarning = "重新导入同一文件可能再次派单，请先到「巡检任务执行」核对。";

function Preview({ report, failed }: { report: ImportReport; failed: boolean }) {
  return (
    <div className="min-w-0 space-y-3">
      <div role="status" className="space-y-1">
        <p className="font-medium tabular-nums">
          共 {report.total} 行 · 通过 {report.valid} 行 · 错误 {report.invalid} 行
          {report.duplicates > 0 && `（含重复 ${report.duplicates} 行）`}
        </p>
        {report.invalid > 0 ? (
          <p className="text-destructive">尚未派单。请修正错误行后重新预检。</p>
        ) : (
          !failed && <p>每行生成一张任务，跨日不拆单。{repeatWarning}</p>
        )}
      </div>
      <div className="max-h-[46dvh] overflow-auto rounded-lg border">
        <table className="data-table min-w-[34rem] table-fixed" aria-label="巡检派单预检明细">
          <thead className="bg-card sticky top-0">
            <tr>
              <th className="w-14">行号</th>
              <th className="w-[34%]">电站 / 方案</th>
              <th className="w-36">计划起止日期</th>
              <th>预检结果</th>
            </tr>
          </thead>
          <tbody className="[overflow-wrap:anywhere] whitespace-normal">
            {report.rows.map((row) => (
              <tr key={row.line} className="align-top">
                <td>{row.line}</td>
                <td>
                  <p>{row.planName || "未匹配方案"}</p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {row.stationId || "未填站号"} · {row.planId || "未填方案号"} ·
                    {row.planVersion === null ? " 版本无效" : ` V${row.planVersion}`}
                  </p>
                  {row.currentVersion !== null && row.currentVersion !== row.planVersion && (
                    <p className="text-muted-foreground text-xs">当前 V{row.currentVersion}</p>
                  )}
                </td>
                <td className="tabular-nums">
                  <p>{row.startDate || "未填开始日"}</p>
                  {(!row.endDate || row.startDate !== row.endDate) && <p>至 {row.endDate || "未填结束日"}</p>}
                </td>
                <td>
                  {row.errors.length ? (
                    <ul className="text-destructive space-y-1">
                      {row.errors.map((error) => (
                        <li key={error}>{error}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-(--series-secondary)">通过 · {row.itemCount} 项</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ReceiptStatus({ state }: { state?: ReceiptState }) {
  if (!state) return <p>正在核对本站原号…</p>;
  if (state.kind === "pending")
    return (
      <p>
        待核 · {state.withdrawalUnverified ? "原号有撤派记录，原件尚未核清" : "暂未核清当前去向"}
        。保留首派回执，请勿重复导入。
      </p>
    );
  const { task } = state;
  const period = periodLabel(task.plannedDate, task.plannedEndDate);
  if (state.kind === "withdrawn")
    return (
      <div className="space-y-1">
        <p>
          已核撤派 · 只读 · 任务 V{task.version} · 撤派前计划 {period}
        </p>
        <p className="whitespace-pre-wrap">
          {timestamp(state.event.at)} · {state.event.note}
        </p>
      </div>
    );
  return (
    <p>
      仍有效 · 任务 V{task.version} · {statusNames[task.status]} · 当前计划 {period}
    </p>
  );
}

function Receipt({ tasks, close }: { tasks: PlannedTask[]; close: () => void }) {
  const { update, station, role } = useStation();
  const { openPage } = useWorkspace();
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<{ revision: number; rows?: ReceiptState[] } | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void readReceipts(role, station.id, tasks, signal).then(
      (rows) => {
        if (!signal.aborted) setResult({ revision, rows });
      },
      () => {
        if (!signal.aborted) setResult({ revision });
      },
    );
    return () => controller.abort();
  }, [role, station.id, tasks, revision]);
  const current = result?.revision === revision ? result : undefined;
  const rows = current?.rows;
  const effective = rows?.filter((row) => row.kind === "effective").length;
  const withdrawn = rows?.filter((row) => row.kind === "withdrawn").length;
  const pending = rows?.filter((row) => row.kind === "pending").length;
  return (
    <div className="space-y-3">
      <p role="status" className="text-sm">
        本批首派回执 {tasks.length} 单
        {rows && ` · 待核 ${pending} 单。已核部分中仍有效 ${effective} 单，已核撤派 ${withdrawn} 单。`}
        {current && !rows && " · 清单未能读取，原号待核"}
      </p>
      <p className="text-sm">
        按本站原号核对，不受列表筛选影响。年度未填按计划开始年。退出有效清单不代表导入失败，请勿重发。
      </p>
      <Button type="button" variant="outline" size="sm" disabled={!current} onClick={() => refresh(revision + 1)}>
        重新核对原号
      </Button>
      <ol className="max-h-[50dvh] divide-y overflow-y-auto rounded-lg border">
        {tasks.map((task, index) => (
          <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
              <p className="font-medium">{task.title}</p>
              <p className="text-sm tabular-nums">
                首派计划 {periodLabel(task.plannedDate, task.plannedEndDate)} · 年度 {taskYear(task) || "未记录"}
              </p>
              <p className="text-muted-foreground text-xs tabular-nums">
                方案 {task.planId} V{task.planVersion} · {task.inspectionItems?.length} 项
              </p>
              <p className="text-sm">
                任务编号 <code className="break-all select-all">{task.id}</code> · 首派 V{task.version}
              </p>
              <ReceiptStatus state={current && !rows ? { kind: "pending" } : rows?.[index]} />
            </div>
            {rows?.[index]?.kind === "effective" && (
              <Button
                size="sm"
                variant="outline"
                aria-label={`查看任务详情 · ${task.id}`}
                onClick={() => {
                  close();
                  update({ taskId: task.id });
                  openPage("/dashboard/tasks");
                }}
              >
                查看详情
              </Button>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

type ImportProps = { reload: () => void; visibleIds: ReadonlySet<string> };

export function restoreImportFocus(trigger: RefObject<HTMLButtonElement | null>, event: Event) {
  // 重置会连同入口一起重建。重选文件时新窗口仍开着，旧窗口不能把焦点移回列表。
  const button = trigger.current;
  if (button?.getAttribute("aria-expanded") === "false") restoreButtonFocus(button, event);
  event.preventDefault();
}

export function ImportTasks({ reload, visibleIds }: ImportProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0);
  return (
    <ImportDialog
      key={round}
      trigger={trigger}
      open={open}
      setOpen={setOpen}
      reset={() => setRound((value) => value + 1)}
      reload={reload}
      visibleIds={visibleIds}
    />
  );
}

function ImportDialog({
  trigger,
  open,
  setOpen,
  reset,
  reload,
  visibleIds,
}: ImportProps & {
  trigger: RefObject<HTMLButtonElement | null>;
  open: boolean;
  setOpen: (open: boolean) => void;
  reset: () => void;
}) {
  const { station, role } = useStation();
  const { execute, busy, failure } = useOperation();
  const [file, setFile] = useState<File>();
  const [checked, setChecked] = useState<CheckedImport | null>(null);
  const [tasks, setTasks] = useState<PlannedTask[] | null>(null);
  const [retry, setRetry] = useState(false);
  const [downloading, setDownloading] = useState(false);
  if (role !== "operator") return null;
  const hidden = checked?.report.rows.filter((row) => !row.errors.length && !visibleIds.has(row.planId)) ?? [];
  const title = checked ? "巡检派单预检" : "导入巡检任务";
  const confirmation = retry ? "按原请求重试" : checked && `确认派单（${checked.report.total} 张）`;

  function changeOpen(next: boolean) {
    if (busy) return;
    setOpen(next);
    if (!next && !retry) reset();
  }

  function preview() {
    if (busy || !file || checked) return;
    setDownloading(false);
    void execute((signal) => previewImport(role, station.id, file, signal), setChecked);
  }

  function confirm() {
    if (busy || tasks || !checked || checked.report.invalid || hidden.length || (failure && !retry)) return;
    void execute(
      async (signal) => {
        try {
          return await confirmImport(role, station.id, checked, signal);
        } catch (error) {
          if (!signal.aborted) setRetry(!(error instanceof ApiError) || error.status === 0 || error.status >= 500);
          throw error;
        }
      },
      (created) => {
        setRetry(false);
        setChecked(null);
        setFile(undefined);
        setTasks(created);
        reload();
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button ref={trigger} variant="outline" disabled={!visibleIds.size && !retry}>
          <FileUp />
          {retry ? "核对派单结果" : "导入巡检任务"}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[92dvh] grid-cols-1 overflow-y-auto text-sm sm:max-w-2xl"
        showCloseButton={!busy}
        onCloseAutoFocus={(event) => restoreImportFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle>{tasks ? "巡检派单结果" : title}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {station.name}（{station.id}）{checked && ` · ${file?.name}`}
          </DialogDescription>
        </DialogHeader>
        <Failure failure={failure} onRefresh={checked ? undefined : reset} />
        {tasks?.every((task) => task.stationId === station.id) && (
          <Receipt key={station.id} tasks={tasks} close={() => changeOpen(false)} />
        )}
        {checked && (
          <>
            {failure && (
              <p role="alert" className="text-destructive">
                {retry
                  ? "未确认派单结果。请按原请求重试，或先到「巡检任务执行」核对，避免重复导入。"
                  : "本次预检已失效，请核对最新方案并重新预检。"}
              </p>
            )}
            {hidden.length > 0 && (
              <p role="alert" className="text-destructive">
                第 {hidden.map((row) => row.line).join("、")} 行的方案不在当前列表中。
                {retry
                  ? "请关闭窗口并重置筛选后，再按原请求核对结果。"
                  : "整批尚未派单，请重选文件或重置筛选后重新预检。"}
              </p>
            )}
            <Preview report={checked.report} failed={Boolean(failure) || hidden.length > 0} />
          </>
        )}
        {!checked && !tasks && (
          <div className="space-y-4">
            <div className="bg-muted/50 flex flex-wrap items-center justify-between gap-3 rounded-lg p-3">
              <span>仅限本站虚构数据 · 预检不派单</span>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setDownloading(true);
                  void execute(
                    (signal) => downloadTemplate(role, station.id, signal),
                    () => toast.success("已请求下载巡检派单样表"),
                  );
                }}
              >
                <Download />
                {busy && downloading ? "下载中…" : "下载 CSV 样表"}
              </Button>
            </div>
            <p className="text-sm">仅在本文件内查重。{repeatWarning}</p>
            <details className="text-sm">
              <summary className="text-primary w-fit cursor-pointer">CSV 填写要求</summary>
              保留样表五列顺序，填写本站编号、当前列表中已启用的方案编号和版本。起止日均填
              YYYY-MM-DD，单日填同一天，结束日不早于开始日。同一方案与起止日不能重复，跨日只派一张。
            </details>
            <div className="space-y-2">
              <Label htmlFor="inspection-file">CSV 文件 · UTF-8 · 最多 20 行数据、16 KiB</Label>
              <Input
                id="inspection-file"
                type="file"
                accept=".csv,text/csv"
                disabled={busy}
                onChange={(event) => setFile(event.target.files?.[0])}
              />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => changeOpen(false)}>
            {tasks || retry ? "关闭" : "取消"}
          </Button>
          {checked && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                if (failure?.conflict) reload();
                reset();
              }}
            >
              重选文件
            </Button>
          )}
          {!tasks && !checked && (
            <Button disabled={!file || busy} onClick={preview}>
              {busy && !downloading ? "预检中…" : "开始预检"}
            </Button>
          )}
          {checked && !checked.report.invalid && !hidden.length && (!failure || retry) && (
            <Button disabled={busy} onClick={confirm}>
              {busy ? "派单中…" : confirmation}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
