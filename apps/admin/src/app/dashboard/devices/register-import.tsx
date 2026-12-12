import { useEffect, useState } from "react";

import { Download, FileUp, History } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, download, jsonRequest, stationPath } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { type Batch, RegisterBatches } from "./register-batches";
import { checkPreview, type ImportSource, type Preview, readSample } from "./register-import-file";

async function withFormatHint<T>(excel: boolean, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (excel && error instanceof ApiError && error.status === 404)
      throw new ApiError("当前服务未提供 Excel 台账功能，仍可下载和导入 CSV 样表。", 404);
    throw error;
  }
}

function TemplateButton({ disabled, describedBy }: { disabled: boolean; describedBy: string }) {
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
  return (
    <fieldset aria-label="下载本站台账样表" className="inline-flex max-w-full -space-x-px">
      {(["Excel", "CSV"] as const).map((type) => (
        <Button
          key={type}
          type="button"
          variant="outline"
          className="relative first:rounded-r-none last:rounded-l-none focus-visible:z-10"
          aria-describedby={describedBy}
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
        {!previous && !report.invalid && report.changed > 0 && <p>预检通过。确认后将整批更新，未变更的行会跳过。</p>}
      </div>
      {report.invalid > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-xs">
            {excel ? "行号与 Excel 工作表一致，包含空行。" : "表头为第 1 行，跨行备注按该条记录的起始行定位。"}
          </p>
          {report.valid > 0 && (
            <Button size="sm" variant="outline" onClick={() => setErrorsOnly(!errorsOnly)}>
              {errorsOnly ? `查看全部 ${report.total} 行` : `只看错误 ${report.invalid} 行`}
            </Button>
          )}
        </div>
      )}
      <div className="max-h-[40dvh] overflow-auto rounded-lg border">
        <table className="data-table">
          <caption className="sr-only">{errorsOnly ? "预检错误行" : "全部预检结果"}</caption>
          <thead className="bg-background sticky top-0 z-10">
            <tr>
              <th className="bg-muted sticky left-0">行号</th>
              <th>设备编号</th>
              <th>资产编号</th>
              <th>预检结果</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.line}>
                <th scope="row" className="bg-background sticky left-0">
                  {row.line}
                </th>
                <td className="max-w-40 [overflow-wrap:anywhere] whitespace-normal">{row.id || "—"}</td>
                <td className="max-w-44 [overflow-wrap:anywhere] whitespace-normal">{row.assetCode || "—"}</td>
                <td className="min-w-44 whitespace-normal">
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
  reset: () => void;
  showBatches: (id: string) => void;
};

function ImportDialog({ disabled, close, reset, showBatches }: ImportProps) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [file, setFile] = useState<File | undefined>(undefined);
  const [checked, setChecked] = useState<{ source: ImportSource; report: Preview } | undefined>(undefined);
  const [reviewing, setReviewing] = useState(false);

  const report = checked?.report;
  const needsReview = Boolean(report && failure);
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
      return { source, report: checkPreview(result, station.id, source.digest) };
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
        const expected = new Map(report.rows.filter((row) => row.changed).map((row) => [row.line, row]));
        if (
          result.stationId !== station.id ||
          !result.id ||
          result.role !== "operator" ||
          result.imported !== report.changed ||
          result.unchanged !== report.unchanged ||
          result.total !== report.total ||
          !Array.isArray(result.rows) ||
          result.rows.length !== report.changed ||
          new Set(result.rows.map((row) => row.line)).size !== report.changed ||
          result.rows.some((row) => {
            const original = expected.get(row.line);
            return (
              row.stationId !== station.id ||
              !original ||
              row.id !== original.id ||
              row.assetCode !== original.assetCode
            );
          })
        ) {
          throw new ApiError("导入结果无法核对，请查询导入记录。", 409);
        }
        return result;
      },
      (result) => {
        toast.success(`已导入 ${result.imported} 行台账资料`);
        showBatches(result.id);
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
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-2xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{report ? "台账导入预检" : "导入台账资料"}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {station.name} · {report ? file?.name : "预检不会写入台账。确认后只更新有变更的行。"}
          </DialogDescription>
        </DialogHeader>
        <Failure failure={failure} onRefresh={report ? undefined : reselect} />
        {needsReview && <p>请先核对导入记录，避免重复提交。如仍需修改，请下载最新样表并重新预检。</p>}
        {report ? (
          <PreviewTable report={report} previous={needsReview} excel={!!checked && "xlsx" in checked.source.content} />
        ) : (
          <div className="space-y-3">
            <div className="bg-muted/50 flex flex-wrap items-center gap-3 rounded-lg p-3">
              <p id="import-scope" className="min-w-0 flex-1 basis-56 text-sm leading-relaxed">
                样表含本站全部设备的当前登记值。请只填写虚构资料。
              </p>
              <TemplateButton disabled={disabled || busy} describedBy="import-scope" />
            </div>
            <ol className="list-decimal space-y-1.5 pl-5 leading-relaxed">
              <li>每台设备只留一行。可删除无需修改的行，保留 7 列表头、设备编号和版本。</li>
              <li>资产编号按文本填写，最多 64 字，本站唯一，忽略大小写。运维单位最多 80 字，备注最多 300 字。</li>
              <li>投运日期和登记日期用 YYYY-MM-DD。日期、运维单位和备注留空会清除原值。</li>
            </ol>
            <div className="space-y-1">
              <Label htmlFor="register-sample">选择 Excel 或 CSV 样表</Label>
              <p className="text-muted-foreground text-xs leading-relaxed" id="sample-format">
                Excel（.xlsx）限 256 KiB，只留一张工作表，使用纯值，去掉公式和合并单元格。CSV 请用 UTF-8
                编码。两种格式均限 100 行数据，七列按 CSV 计不超过 24 KiB。
              </p>
            </div>
            <Input
              id="register-sample"
              aria-describedby="sample-format"
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={busy || Boolean(file)}
              onChange={(event) => setFile(event.target.files?.[0])}
            />
          </div>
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
          {needsReview && <Button onClick={() => setReviewing(true)}>核对导入记录</Button>}
          {report && !failure && (
            <Button disabled={!canConfirm} onClick={confirmImport}>
              {busy ? "正在导入…" : "确认整批导入"}
            </Button>
          )}
          {!report && (
            <Button disabled={!file || busy || failure?.conflict} onClick={preview}>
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
  const [upload, setUpload] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [batches, setBatches] = useState<{ id?: string }>();
  return (
    <>
      <TemplateButton disabled={disabled} describedBy="register-scope" />
      <Button variant="outline" disabled={disabled} onClick={() => setBatches({})}>
        <History />
        导入记录
      </Button>
      {role === "operator" && (
        <Button disabled={disabled} onClick={() => setUpload(true)}>
          <FileUp />
          导入台账
        </Button>
      )}
      {upload && role === "operator" && (
        <ImportDialog
          key={attempt}
          disabled={disabled}
          close={(refresh) => {
            setUpload(false);
            if (refresh) reload();
          }}
          reset={() => {
            setAttempt((value) => value + 1);
            reload();
          }}
          showBatches={(id) => {
            setUpload(false);
            setBatches({ id });
            reload();
          }}
        />
      )}
      {batches && <RegisterBatches initialId={batches.id} close={() => setBatches(undefined)} />}
    </>
  );
}
