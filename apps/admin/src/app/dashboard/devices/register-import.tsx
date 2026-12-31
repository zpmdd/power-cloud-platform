import { useEffect, useRef, useState } from "react";

import { ChevronDown, Download, FileUp, History } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  restoreDialogFocus,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, download, jsonRequest, stationPath } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import { type Batch, RegisterBatches } from "./register-batches";
import {
  checkPreview,
  type ImportSource,
  legacyPreview,
  matchesPreview,
  type Preview,
  readSample,
} from "./register-import-file";
import { focusStep } from "./register-navigation";
import type { RegisterRow } from "./registration";

async function withFormatHint<T>(excel: boolean, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (excel && error instanceof ApiError && error.status === 404)
      throw new ApiError("当前服务未提供 Excel 台账功能，仍可下载和导入 CSV 样表。", 404);
    throw error;
  }
}

function TemplateButton({ disabled, describedBy }: { disabled: boolean; describedBy?: string }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation({ readOnly: true });
  useEffect(() => {
    if (failure) toast.error(failure.message);
  }, [failure]);
  function getTemplate(excel: boolean) {
    const type = excel ? "Excel" : "CSV";
    const path = stationPath(station.id, excel ? "assets/register/export.xlsx" : "assets/register/export");
    const filename = `电力云平台-设备台账-${station.id}（虚构样表）.${excel ? "xlsx" : "csv"}`;
    void execute(
      (signal) => withFormatHint(excel, () => download(role, path, signal, filename)),
      () => toast.success(`已请求下载本站最新 ${type} 样表`),
    );
  }
  const formats = (
    <fieldset aria-label="下载本站台账样表" className="flex min-w-0 flex-wrap gap-2">
      {(["Excel", "CSV"] as const).map((type) => (
        <Button
          key={type}
          type="button"
          variant="outline"
          className="min-h-[36px] text-(length:--work-body)"
          aria-describedby={describedBy ?? "sample-scope"}
          aria-label={`下载 ${type} 样表（含本站现值）`}
          disabled={disabled || busy}
          onClick={() => getTemplate(type === "Excel")}
        >
          <Download />
          {type} 样表
        </Button>
      ))}
    </fieldset>
  );
  if (describedBy) return formats;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>
          下载样表 <ChevronDown aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="下载台账样表" className="w-fit max-w-[90vw] space-y-2">
        <p id="sample-scope" className="text-sm">
          本站全部已接入设备 · 含登记现值
        </p>
        {formats}
      </PopoverContent>
    </Popover>
  );
}

function PreviewTable({ report, previous, excel }: { report: Preview; previous: boolean; excel: boolean }) {
  const [errorsOnly, setErrorsOnly] = useState(report.invalid > 0);
  const rows = errorsOnly ? report.rows.filter((row) => row.errors.length > 0) : report.rows;
  return (
    <>
      <div role="status" className="space-y-1">
        {previous && <p className="font-medium">上次预检结果，仅供核对</p>}
        <p>
          共 {report.total} 行 · 有变更 {report.changed} 行 · 未变更 {report.unchanged} 行 · 错误 {report.invalid} 行
        </p>
        {report.invalid > 0 && (
          <p className="text-destructive">整批未写入。请按行号修正后重选文件并预检。若记录已变更，请重新下载样表。</p>
        )}
        {!report.invalid && !report.changed && <p>样表与当前台账一致，无需导入。</p>}
      </div>
      {report.invalid > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-sm">
            {excel ? "行号与 Excel 工作表一致，包含空行。" : "表头为第 1 行，跨行备注按该条记录的起始行定位。"}
          </p>
          {report.valid > 0 && (
            <Button size="sm" variant="outline" onClick={() => setErrorsOnly(!errorsOnly)}>
              {errorsOnly ? `查看全部 ${report.total} 行` : `只看错误 ${report.invalid} 行`}
            </Button>
          )}
        </div>
      )}
      <div className="@container max-h-[40dvh] overflow-auto rounded-lg border">
        <table className="data-table @max-lg:block @max-lg:[&_tbody]:block @max-lg:[&_td]:px-2 @max-lg:[&_td]:py-1.5 @max-lg:[&_th]:px-2 @max-lg:[&_tr]:grid @max-lg:[&_tr]:grid-cols-[3rem_minmax(0,1fr)_minmax(0,1fr)]">
          <caption className="sr-only">{errorsOnly ? "预检错误行" : "全部预检结果"}</caption>
          <thead className="bg-background sticky top-0 z-10 @max-lg:block">
            <tr>
              <th className="bg-muted sticky left-0">行号</th>
              <th>设备编号</th>
              <th>资产编号</th>
              <th className="@max-lg:sr-only">预检结果</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.line} className="@max-lg:border-b @max-lg:last:border-0 @max-lg:[&>*]:border-0">
                <th scope="row" className="bg-background sticky left-0 @max-lg:row-span-2 @max-lg:pt-1.5">
                  {row.line}
                </th>
                <td className="max-w-40 [overflow-wrap:anywhere] whitespace-normal">{row.id || "—"}</td>
                <td className="max-w-44 [overflow-wrap:anywhere] whitespace-normal">{row.assetCode || "—"}</td>
                <td className="whitespace-normal @max-lg:col-span-2 @max-lg:col-start-2 @max-lg:[overflow-wrap:anywhere] @lg:min-w-44">
                  {row.errors.length ? (
                    <ul className="text-destructive space-y-1">
                      {row.errors.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                    </ul>
                  ) : (
                    <span>{row.changed ? "有变更" : "未变更"}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

type ImportProps = {
  disabled: boolean;
  close: (refresh: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  reset: () => void;
  showBatches: (id: string, report: Preview) => void;
};

// 仅替换确认阶段会引导再次提交的提示，保留权限、文件等具体错误。
const confirmationReasons = new Map([
  ["暂时无法连接本地服务，请检查服务状态后重试。", "连接中断，导入结果待核对。"],
  ["请求超时，请刷新核对最新数据。", "请求超时，导入结果待核对。"],
  ["文件已导入或本站台账已变化，请重新预检", "文件可能已导入，或本站台账已变化。"],
  ["文件或站点发生变化，请重新预检", "文件或站点发生变化。"],
  ["设备台账已变更，请刷新", "设备台账已变更。"],
  ["台账编号或版本冲突，未写入任何变更，请刷新后重试", "台账编号或版本冲突。"],
  ["导入结果无法核对，请查询导入记录。", "导入回执与预检不符。"],
]);

// 文件框锁定时，原生选择器可能还没交出焦点。等本轮 change 结束后只接续一次。
export function focusPreviewAfterSelection(button: HTMLButtonElement | null) {
  const view = button?.ownerDocument.defaultView;
  if (!button || !view) return;
  const frame = view.requestAnimationFrame(() => {
    const picker = button.closest('[role="dialog"]')?.querySelector<HTMLInputElement>("#register-sample:disabled");
    if (picker && picker === button.ownerDocument.activeElement) picker.blur();
    resumeTaskFocus(button);
  });
  return () => view.cancelAnimationFrame(frame);
}

function ImportDialog({ disabled, close, reset, showBatches, onCloseAutoFocus }: ImportProps) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [file, setFile] = useState<File | undefined>(undefined);
  const [checked, setChecked] = useState<{ source: ImportSource; report: Preview } | undefined>(undefined);
  const [reviewing, setReviewing] = useState(false);

  const report = checked?.report;
  const needsReview = !!report && !!failure;
  const displayFailure = needsReview
    ? {
        ...failure,
        message: `${confirmationReasons.get(failure.message) ?? failure.message} 请按设备编号和行号核对导入记录，勿重复提交。`,
      }
    : failure;
  const dirty = Boolean(file || checked);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    needsReview
      ? "请先核对导入记录。继续将清除本次预检和待核对提示，不会撤销已写入的资料。"
      : "继续将清除本次文件选择和预检结果，原文件不受影响。",
  );
  const notice = needsReview ? "请先核对导入记录，避免重复导入。" : "请先完成台账导入或取消本次选择。";
  useScopeChangeNotice(dirty || busy ? notice : undefined, { navigation: true });
  const canConfirm =
    role === "operator" &&
    !busy &&
    !failure &&
    report?.stationId === station.id &&
    report.previewId &&
    !report.invalid &&
    report.changed > 0 &&
    report.valid === report.total;

  function dismiss() {
    if (!busy) confirmDiscard(() => close(needsReview));
  }

  function reselect() {
    if (!busy) confirmDiscard(reset);
  }

  function preview() {
    if (role !== "operator" || !file || busy || checked) return;
    void execute(async (signal) => {
      const source = await readSample(file, station.id, signal);
      const result = await withFormatHint("xlsx" in source.content, () =>
        jsonRequest<Preview>(role, stationPath(station.id, source.path), signal, {
          method: "POST",
          body: { preview: true, ...source.content },
        }),
      );
      const preview = checkPreview(result, station.id, source.digest);
      if (preview.previewId && preview.rows.some((row) => row.changed && row.nextVersion === undefined)) {
        if ("xlsx" in source.content) throw new ApiError("缺少台账预期版本，请重新预检。", 400);
        const rows = await jsonRequest<RegisterRow[]>(role, stationPath(station.id, "assets/register"), signal);
        return { source, report: legacyPreview(preview, rows) };
      }
      return { source, report: preview };
    }, setChecked);
  }

  function confirmImport() {
    if (!canConfirm || !checked || !report) return;
    void execute(
      async (signal) => {
        const { source } = checked;
        const result = await withFormatHint("xlsx" in source.content, () =>
          jsonRequest<Batch>(role, stationPath(station.id, source.path), signal, {
            method: "POST",
            body: { preview: false, ...source.content, previewId: report.previewId },
          }),
        );
        if (!matchesPreview(result, report)) {
          throw new ApiError("导入结果无法核对，请查询导入记录。", 409);
        }
        return result;
      },
      (result) => {
        toast.success(`已导入 ${result.imported} 行台账资料`);
        showBatches(result.id, report);
      },
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        showCloseButton={!busy}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle ref={report ? focusStep : undefined} tabIndex={-1}>
            {report ? "台账导入预检" : "导入台账资料"}
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {station.name}
            {report && (
              <>
                {" "}
                · <bdi>{file?.name}</bdi>
              </>
            )}
            <span id="import-scope" className="block">
              仅限本站已接入设备的虚构资料，不含手工台账。
            </span>
          </DialogDescription>
        </DialogHeader>
        <Failure failure={displayFailure} onRefresh={report ? undefined : reselect} />
        {needsReview && <p>未找到批次时请先核对台账，后续修改须使用最新样表。</p>}
        {report ? (
          <PreviewTable report={report} previous={needsReview} excel={!!checked && "xlsx" in checked.source.content} />
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="register-sample">Excel 或 CSV 样表（最多 100 行）</Label>
              <Input
                id="register-sample"
                className="disabled:text-foreground! disabled:file:text-muted-foreground disabled:opacity-100!"
                aria-describedby="import-scope sample-format"
                type="file"
                accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                disabled={busy || Boolean(file)}
                onChange={(event) => setFile(event.target.files?.[0])}
              />
            </div>
            <div className="bg-muted/50 flex flex-wrap items-center justify-between gap-3 rounded-lg p-3">
              <p id="import-template">样表含本站全部已接入设备的登记现值</p>
              <TemplateButton disabled={disabled || busy} describedBy="import-template" />
            </div>
            <details>
              <summary className="w-fit cursor-pointer text-(--series-primary)">文件限制与填写规则</summary>
              <ol id="sample-format" className="mt-2 list-decimal space-y-1.5 pl-5 leading-relaxed">
                <li>Excel 限 256 KiB、单表纯值、无合并单元格。CSV 用 UTF-8。七列按 CSV 计不超过 24 KiB。</li>
                <li>每台设备只留一行。可删除无需修改的行，保留 7 列表头、设备编号和版本。</li>
                <li>
                  资产编号按文本填写，最多 64 字，在本站已接入设备中唯一，忽略大小写。运维单位最多 80 字，备注最多 300
                  字。
                </li>
                <li>投运日期和登记日期用 YYYY-MM-DD。</li>
              </ol>
            </details>
          </div>
        )}
        {(!report || (!report.invalid && report.changed > 0 && !needsReview)) && (
          <p className="font-medium" id="import-effects">
            {report ? "确认后仅更新变更行。" : "预检不会写入台账。"}
            导入时，投运日期、登记日期、运维单位和备注留空会清除原值。
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={dismiss}>
            取消
          </Button>
          {file && (
            <Button variant="outline" disabled={busy} onClick={reselect}>
              重选文件
            </Button>
          )}
          {needsReview && (
            <Button aria-haspopup="dialog" onClick={() => setReviewing(true)}>
              核对导入记录
            </Button>
          )}
          {report && !failure && (
            <Button
              aria-describedby={canConfirm ? "import-effects" : undefined}
              disabled={!canConfirm}
              onClick={confirmImport}
            >
              {busy ? "正在导入…" : "确认整批导入"}
            </Button>
          )}
          {!report && (
            <Button
              ref={file ? focusPreviewAfterSelection : undefined}
              disabled={!file || busy || failure?.conflict}
              onClick={preview}
            >
              {busy ? "预检中…" : "开始预检"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
      {reviewing && <RegisterBatches close={() => setReviewing(false)} />}
      {discardDialog}
    </Dialog>
  );
}

export function RegisterActions({ disabled, reload }: { disabled: boolean; reload: () => void }) {
  const { role } = useStation();
  const importTrigger = useRef<HTMLButtonElement>(null);
  const [upload, setUpload] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [batches, setBatches] = useState<{ id?: string; report?: Preview }>();
  // 重选会重建表单，导入完成后又会换成批次窗，保留进入这段操作的原按钮。
  function focusImport(event: Event) {
    restoreDialogFocus(importTrigger.current, event);
  }
  return (
    <>
      <TemplateButton disabled={disabled} />
      <Button variant="outline" aria-haspopup="dialog" disabled={disabled} onClick={() => setBatches({})}>
        <History />
        导入记录
      </Button>
      {role === "operator" && (
        <Button ref={importTrigger} aria-haspopup="dialog" disabled={disabled} onClick={() => setUpload(true)}>
          <FileUp />
          导入台账
        </Button>
      )}
      {upload && role === "operator" && (
        <ImportDialog
          key={attempt}
          onCloseAutoFocus={attempt ? focusImport : undefined}
          disabled={disabled}
          close={(refresh) => {
            setUpload(false);
            if (refresh) reload();
          }}
          reset={() => {
            setAttempt((value) => value + 1);
            reload();
          }}
          showBatches={(id, report) => {
            setUpload(false);
            setBatches({ id, report });
            reload();
          }}
        />
      )}
      {batches && (
        <RegisterBatches
          initialId={batches.id}
          report={batches.report}
          close={() => setBatches(undefined)}
          onCloseAutoFocus={batches.id ? focusImport : undefined}
        />
      )}
    </>
  );
}
