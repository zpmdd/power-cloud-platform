import { useId, useRef, useState } from "react";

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
} from "@/components/ui/dialog";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, download } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { useDialogSteps, useStepTitle } from "./dialog-focus";
import type { ProductionTask } from "./production";
import {
  type CheckedImport,
  canImport,
  confirmImport,
  type ImportReport,
  importPath,
  previewImport,
} from "./production-csv";

function SampleButton({ disabled }: { disabled: boolean }) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        disabled={disabled || busy}
        onClick={() =>
          void execute(
            (signal) => download(role, importPath(station.id), signal, `生产任务直接下达虚构样表-${station.id}.csv`),
            () => toast.success("已请求下载本站生产任务虚构样表"),
          )
        }
      >
        <Download />
        {busy ? "正在下载…" : "下载 CSV 样表"}
      </Button>
      <Failure failure={failure} />
    </div>
  );
}

export function PreviewRows({ report }: { report: ImportReport }) {
  return (
    <div className="min-w-0 space-y-2">
      <p role="status" className="text-sm tabular-nums">
        共 {report.total} 行 · 有效 {report.valid} 行 · 错误 {report.invalid} 行 · 本文件内重复 {report.duplicates} 行
      </p>
      {report.invalid > 0 && (
        <p role="alert" className="text-destructive text-sm">
          整批未下达。表头为第 1 行，请按行号修正后重新选择文件。
        </p>
      )}
      <div className="max-h-[40dvh] overflow-auto rounded-lg border">
        <table className="data-table">
          <caption className="sr-only">本站生产任务导入预检</caption>
          <thead className="bg-background sticky top-0 z-10">
            <tr>
              <th className="bg-muted sticky left-0">行号</th>
              <th>电站与生产方案</th>
              <th>计划起止日期</th>
              <th>预检结果</th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((row) => (
              <tr key={row.line}>
                <th scope="row" className="bg-background sticky left-0">
                  {row.line}
                </th>
                <td className="max-w-64 min-w-44 space-y-1 [overflow-wrap:anywhere] whitespace-normal">
                  <p className="font-medium">{row.planName || "未匹配本站方案"}</p>
                  {row.title && <p className="text-xs">{row.title}</p>}
                  <p className="text-muted-foreground text-xs">
                    {row.stationId || "—"} · {row.planId || "—"} · 版本 {row.planVersion ?? "—"}
                    {row.currentVersion !== null &&
                      row.currentVersion !== row.planVersion &&
                      `（当前 ${row.currentVersion}）`}
                  </p>
                </td>
                <td className="max-w-40 min-w-32 text-xs [overflow-wrap:anywhere] whitespace-normal tabular-nums">
                  <p>{row.startDate || "—"}</p>
                  <p>至 {row.endDate || "—"}</p>
                </td>
                <td className="max-w-64 min-w-36 [overflow-wrap:anywhere] whitespace-normal">
                  {row.errors.length ? (
                    <ul className="text-destructive space-y-1 text-xs">
                      {row.errors.map((error) => (
                        <li key={error}>{error}</li>
                      ))}
                    </ul>
                  ) : (
                    "通过"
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

type Props = {
  currentProject?: string;
  close: () => void;
  refresh: () => void;
  imported: (tasks: ProductionTask[]) => void;
};

export function ImportDialog(props: Props) {
  const dialogSteps = useDialogSteps();
  const [selection, setSelection] = useState<{ file?: File; revision: number }>({ revision: 0 });
  return (
    <ImportStep
      key={selection.revision}
      dialogSteps={dialogSteps}
      {...props}
      file={selection.file}
      choose={(file) => setSelection({ file, revision: selection.revision + 1 })}
    />
  );
}

function ImportStep({
  dialogSteps,
  currentProject,
  file,
  choose,
  close,
  refresh,
  imported,
}: Props & { dialogSteps: ReturnType<typeof useDialogSteps>; file?: File; choose: (file?: File) => void }) {
  const { role, station } = useStation();
  const input = useRef<HTMLInputElement>(null);
  const noticeId = useId();
  const [checked, setChecked] = useState<CheckedImport>();
  const titleRef = useStepTitle(!!checked);
  const [retryId, setRetryId] = useState("");
  const { busy, failure, execute } = useOperation();
  const blocked = busy || Boolean(failure?.conflict);
  const project = checked ? checked.report.project : undefined;
  const mismatch = project && currentProject && project !== currentProject;
  const allowed = checked && !mismatch && canImport(checked.report, station.id);
  const uncertain = Boolean(retryId);
  const refreshOnClose = uncertain || Boolean(failure?.conflict) || Boolean(mismatch);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    uncertain,
    "本次下达可能已经成功。关闭后将无法重试原请求，请先在维护查询中核对工单，避免重复下达。",
  );
  useScopeChangeNotice(busy || uncertain ? "请先核对本次 CSV 导入结果，再离开或切换。" : undefined, {
    month: true,
    navigation: true,
  });

  function quit() {
    if (!busy) confirmDiscard(refreshOnClose ? refresh : close);
  }

  function preview() {
    if (!file || blocked || role !== "operator" || uncertain) return;
    setChecked(undefined);
    void execute((signal) => previewImport(signal, role, station.id, file), setChecked);
  }

  function confirm() {
    if (!checked || !allowed || blocked || role !== "operator") return;
    void execute(async (signal) => {
      const requestId = retryId || crypto.randomUUID();
      try {
        const tasks = await confirmImport(signal, role, station.id, checked, requestId);
        if (tasks.some((task) => typeof task.id !== "string" || !task.id.trim()))
          throw new ApiError("下达回执缺少工单编号，请核对本站工单。", 502);
        return tasks;
      } catch (error) {
        if (!signal.aborted && (!(error instanceof ApiError) || error.status === 408 || error.status >= 500)) {
          setRetryId(requestId);
        }
        throw error;
      }
    }, imported);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !uncertain) quit();
      }}
    >
      <DialogContent
        {...dialogSteps}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-3xl"
        showCloseButton={!busy && !uncertain}
      >
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {checked ? "生产任务 CSV 预检结果" : "导入生产任务 CSV"}
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {station.name} · {station.id} · 所属项目部 {currentProject ?? project ?? "本站档案暂未提供"} ·
            仅限本站虚构演示
          </DialogDescription>
        </DialogHeader>
        <p className="rounded-lg bg-amber-500/10 p-3 text-sm font-medium text-amber-900 dark:text-amber-200">
          {checked
            ? "确认后按文件顺序直接下达，不经执行前预审。"
            : "预检不创建工单。确认导入后直接下达，不经执行前预审。"}
        </p>
        {!checked && (
          <div className="min-w-0 space-y-3">
            <details className="text-muted-foreground text-sm">
              <summary className="w-fit cursor-pointer">CSV 填写要求</summary>
              仅用本站可派主任务样表，保留表头和方案版本。日期格式
              YYYY-MM-DD，开始日须在执行月份内。同一方案不能重复填写相同的起止日期。
            </details>
            <div className="space-y-2 rounded-lg border border-dashed p-4">
              <input
                ref={input}
                type="file"
                hidden
                accept=".csv,text/csv"
                aria-label="生产任务 CSV 文件"
                disabled={busy}
                onChange={(event) => {
                  const selected = event.target.files?.[0];
                  if (selected) choose(selected);
                }}
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
                  <FileUp />
                  {file ? "重新选择文件" : "选择 CSV 文件"}
                </Button>
                <SampleButton disabled={busy} />
              </div>
              <p className="text-muted-foreground">UTF-8 · 每次 1 至 20 条任务 · 最多 16 KiB</p>
              <p>仅在本文件内查重，重复导入可能再次下达。</p>
              {file && (
                <p className="text-sm [overflow-wrap:anywhere]">
                  {file.name} · {file.size} 字节
                </p>
              )}
            </div>
          </div>
        )}
        {checked && (
          <>
            <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
              {file?.name} · {failure?.conflict ? "预检已失效，以下为上次结果" : "预检记录"}
            </p>
            <PreviewRows report={checked.report} />
            {!project && <p className="text-muted-foreground text-xs">当前服务的预检未记录项目部。</p>}
            {allowed && !blocked && !uncertain && (
              <p id={noticeId} role="status" className="text-sm leading-6">
                确认时再核方案版本。仅在本文件内查重，未比对已有工单。
                <strong className="font-medium">重复导入可能再次下达。</strong>
              </p>
            )}
            {mismatch && (
              <p role="alert" className="text-destructive text-sm">
                预检项目部与本站档案不符，请关闭并刷新。
              </p>
            )}
            {!allowed && !mismatch && !checked.report.invalid && (
              <p role="alert" className="text-destructive text-sm">
                预检信息不完整，请重新预检。
              </p>
            )}
          </>
        )}
        <Failure failure={failure} />
        {failure?.conflict && <p className="text-sm">请核对最新方案版本和已下达工单，修正文件后重新预检。</p>}
        {uncertain && (
          <p id={noticeId} role="alert" className="text-sm">
            下达结果尚未确认。
            {allowed && !failure?.conflict && "请点“重试原请求”取回本次结果，已下达的工单不会重复创建。"}
            若关闭窗口，请先在“维护查询”核对工单，重新导入可能再次下达。
          </p>
        )}
        {busy && (
          <p role="status" className="text-sm">
            {checked ? "正在确认下达…" : "正在预检…"}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={quit}>
            {refreshOnClose ? "关闭并刷新" : "关闭"}
          </Button>
          {checked && !uncertain && (
            <Button variant="outline" disabled={busy} onClick={() => choose()}>
              返回重选
            </Button>
          )}
          {allowed && checked && (
            <Button
              type="button"
              disabled={blocked}
              aria-describedby={blocked ? undefined : noticeId}
              onClick={confirm}
            >
              {uncertain ? "重试原请求" : `确认直接下达 ${checked.report.total} 条`}
            </Button>
          )}
          {!allowed && !uncertain && (
            <Button type="button" disabled={blocked || !file} onClick={preview}>
              {failure || checked ? "重新预检" : "开始预检"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
