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

type Preview = {
  stationId: string;
  total: number;
  valid: number;
  invalid: number;
  changed: number;
  unchanged: number;
  previewId: string | null;
  rows: { line: number; id: string; assetCode: string; changed: boolean; errors: string[] }[];
};

function TemplateButton({ disabled, describedBy }: { disabled: boolean; describedBy: string }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  useEffect(() => {
    if (failure) toast.error(failure.message);
  }, [failure]);
  return (
    <Button
      variant="outline"
      aria-describedby={describedBy}
      disabled={disabled || busy}
      onClick={() =>
        void execute(
          (signal) =>
            download(
              role,
              stationPath(station.id, "assets/register/export"),
              signal,
              `设备台账-${station.id}（虚构样表）.csv`,
            ),
          () => toast.success("已请求下载本站最新台账样表"),
        )
      }
    >
      <Download />
      {busy ? "下载中…" : "下载 CSV 样表（含本站现值）"}
    </Button>
  );
}

async function readCSV(file: File) {
  if (!file.name.toLowerCase().endsWith(".csv")) throw new ApiError("请选择 CSV 文件。", 400);
  if (!file.size) throw new ApiError("文件为空，请选择已填写的 CSV 样表。", 400);
  if (file.size > 24 * 1024) throw new ApiError("文件超过 24 KiB，请拆分后再预检。", 400);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new ApiError("文件读取失败，请确认文件可读并保存为 UTF-8 编码。", 400);
  }
}

function PreviewTable({ report, previous }: { report: Preview; previous: boolean }) {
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
          <p className="text-muted-foreground text-xs">表头为第 1 行，跨行备注按该条记录的起始行定位。</p>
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
  const [checked, setChecked] = useState<{ csv: string; report: Preview } | undefined>(undefined);
  const [reviewing, setReviewing] = useState(false);
  const path = stationPath(station.id, "assets/register/import");
  const report = checked?.report;
  const needsReview = Boolean(report && failure);
  const dirty = Boolean(file || checked);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    needsReview
      ? "请先核对导入记录。继续将清除本次预检和待核对提示，不会撤销已写入的资料。"
      : "继续将清除本次文件选择和预检结果，原 CSV 文件不受影响。",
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
      const csv = await readCSV(file);
      signal.throwIfAborted();
      const result = await jsonRequest<Preview>(role, path, signal, { method: "POST", body: { preview: true, csv } });
      if (
        result.stationId !== station.id ||
        result.total !== result.rows.length ||
        result.invalid !== result.rows.filter((row) => row.errors.length > 0).length ||
        result.changed !== result.rows.filter((row) => row.changed).length
      ) {
        throw new ApiError("无法核对本站预检结果，请重新选择样表。", 400);
      }
      return { csv, report: result };
    }, setChecked);
  }

  function confirmImport() {
    if (!canConfirm || !checked || !report) return;
    void execute(
      async (signal) => {
        const result = await jsonRequest<Batch>(role, path, signal, {
          method: "POST",
          body: { preview: false, csv: checked.csv, previewId: report.previewId },
        });
        const expected = new Map(report.rows.filter((row) => row.changed).map((row) => [row.line, row]));
        if (
          result.stationId !== station.id ||
          !result.id ||
          result.imported !== report.changed ||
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
          <PreviewTable report={report} previous={needsReview} />
        ) : (
          <div className="space-y-3">
            <div className="bg-muted/50 flex flex-wrap items-center gap-3 rounded-lg p-3">
              <p id="import-scope" className="min-w-0 flex-1 basis-56 text-sm leading-relaxed">
                样表含本站全部设备的当前登记值，只能更新已有设备。请填写虚构资料。
              </p>
              <TemplateButton disabled={disabled || busy} describedBy="import-scope" />
            </div>
            <ol className="list-decimal space-y-1.5 pl-5 leading-relaxed">
              <li>可删除无需修改的行。保留原表头和 7 列顺序，不改设备编号和版本。每台设备只留一行。</li>
              <li>资产编号必填，最多 64 字，本站唯一，不区分大小写。运维单位最多 80 字，备注最多 300 字。</li>
              <li>投运日期和登记日期用 YYYY-MM-DD。日期、运维单位和备注留空会清除原值。</li>
            </ol>
            <Label htmlFor="register-csv">CSV 样表 · UTF-8 · 最多 100 行数据、24 KiB</Label>
            <Input
              id="register-csv"
              type="file"
              accept=".csv,text/csv"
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
          导入 CSV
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
