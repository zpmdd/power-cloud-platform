import { useState } from "react";

import { Download } from "lucide-react";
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
import { ApiError, download } from "@/lib/api";

import { useStation } from "../../_components/scope";
import { Failure } from "../../_components/state";
import { type CheckedFile, confirmFile, importPath, type Preview, previewFile } from "./hazard-csv";
import { type Hazard, weeksInMonth } from "./safety";

type Props = {
  close: () => void;
  refresh: () => void;
  imported: (rows: Hazard[]) => void;
  openRecord: (id: string) => void;
  openReport: (month: string, week: string) => void;
};

export function HazardTemplate({ disabled }: { disabled?: boolean }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        disabled={busy || disabled}
        onClick={() =>
          void execute(
            (signal) => download(role, importPath(station.id), signal, `独立隐患-${station.id}（虚构样表）.csv`),
            () => toast.success("已请求下载本站独立隐患样表"),
          )
        }
      >
        <Download />
        {busy ? "下载中…" : "下载隐患 CSV 样表"}
      </Button>
      <Failure failure={failure} />
    </div>
  );
}

function ImportRows({
  report,
  receipt,
  openRecord,
  openReport,
}: Pick<Props, "openRecord" | "openReport"> & { report: Preview; receipt?: Hazard[] }) {
  const [errorsOnly, setErrorsOnly] = useState(false);
  const rows = errorsOnly ? report.rows.filter((row) => row.errors.length) : report.rows;
  return (
    <section className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="font-medium tabular-nums">
          {receipt
            ? `已登记 ${receipt.length} 条独立隐患 · 初始状态为待整改`
            : `共 ${report.total} 行 · 通过 ${report.valid} 行 · 错误 ${report.invalid} 行`}
        </p>
        {report.invalid > 0 && report.valid > 0 && (
          <Button variant="outline" size="sm" aria-pressed={errorsOnly} onClick={() => setErrorsOnly(!errorsOnly)}>
            {errorsOnly ? "查看全部" : "仅看错误行"}
          </Button>
        )}
      </div>
      {report.invalid > 0 && (
        <p className="text-destructive text-sm">整批未写入。请按原文件行号修正，重新选择文件并预检。</p>
      )}
      <div className="max-h-[43dvh] overflow-auto rounded-lg border">
        <table className="data-table" aria-label={receipt ? "独立隐患登记结果" : "独立隐患逐行预检"}>
          <thead className="bg-popover sticky top-0 z-10">
            <tr>
              <th>行号 / 站点</th>
              <th>项目部 / 位置</th>
              <th>隐患内容</th>
              <th>整改责任人 / 期限</th>
              <th>发现日期</th>
              <th>{receipt ? "登记结果" : "预检结果"}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const hazard = receipt?.[index];
              const month = row.foundDate.slice(0, 7);
              const week =
                hazard && weeksInMonth(month).find((item) => item.start <= row.foundDate && row.foundDate <= item.end);
              return (
                <tr key={row.line}>
                  <td className="max-w-28 [overflow-wrap:anywhere] whitespace-normal">
                    第 {row.line} 行<p className="text-muted-foreground text-xs">{row.stationId || "未填"}</p>
                  </td>
                  <td className="max-w-44 [overflow-wrap:anywhere] whitespace-normal">
                    {row.project || "未填"}
                    <p className="text-muted-foreground text-xs">{row.location || "—"}</p>
                  </td>
                  <td className="max-w-60 min-w-36 [overflow-wrap:anywhere] whitespace-pre-wrap">
                    {row.description || "未填"}
                  </td>
                  <td className="max-w-44 [overflow-wrap:anywhere] whitespace-normal">
                    {row.owner || "—"}
                    <p className="text-muted-foreground text-xs">{row.dueDate || "未填"}</p>
                  </td>
                  <td className="max-w-36 [overflow-wrap:anywhere] whitespace-normal">
                    {row.foundDate || "未填"}
                    {hazard && (
                      <div className="flex gap-2">
                        {week && (
                          <Button
                            size="sm"
                            variant="link"
                            className="h-auto px-0"
                            aria-label={`查看第 ${row.line} 行发现日所在周的周报 ${week.value}`}
                            onClick={() => openReport(month, week.value)}
                          >
                            周报
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="link"
                          className="h-auto px-0"
                          aria-label={`查看第 ${row.line} 行发现日所在月的月报 ${month}`}
                          onClick={() => openReport(month, "")}
                        >
                          月报
                        </Button>
                      </div>
                    )}
                  </td>
                  <td className="max-w-56 min-w-32 [overflow-wrap:anywhere] whitespace-normal">
                    {hazard && (
                      <Button
                        size="sm"
                        variant="link"
                        className="h-auto max-w-full px-0 text-left wrap-anywhere whitespace-normal"
                        onClick={() => openRecord(hazard.id)}
                      >
                        详情 #{hazard.id}
                      </Button>
                    )}
                    {!hazard && !row.errors.length && "通过"}
                    {row.errors.length > 0 && (
                      <ul className="text-destructive space-y-1">
                        {row.errors.map((message) => (
                          <li key={message}>{message}</li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function HazardImportDialog(props: Props) {
  const [attempt, setAttempt] = useState(0);
  return <ImportSession key={attempt} {...props} reset={() => setAttempt((n) => n + 1)} />;
}

function ImportSession({ close, reset, refresh, imported, openRecord, openReport }: Props & { reset: () => void }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  const [file, setFile] = useState<File | undefined>(undefined);
  const [checked, setChecked] = useState<CheckedFile | undefined>(undefined);
  const [receipt, setReceipt] = useState<Hazard[] | undefined>(undefined);
  const [uncertain, setUncertain] = useState(false);
  const report = checked?.report;
  const ready = Boolean(report?.previewId && !report.invalid && report.stationId === station.id);
  const retry = uncertain && Boolean(failure);
  const cancelText = failure && checked ? "关闭并刷新台账" : "取消";
  const confirmText = retry ? "重试原请求" : `确认导入 ${report?.total} 条`;

  function preview() {
    if (role !== "operator" || busy || !file || checked) return;
    void execute((signal) => previewFile(role, station.id, file, signal), setChecked);
  }

  function confirm() {
    if (role !== "operator" || busy || !ready || !checked || receipt || (failure && !retry)) return;
    void execute(
      async (signal) => {
        try {
          return await confirmFile(role, station.id, checked, signal);
        } catch (error) {
          if (!signal.aborted) {
            setUncertain(!(error instanceof ApiError) || !error.status || error.status === 408 || error.status >= 500);
          }
          throw error;
        }
      },
      (rows) => {
        setReceipt(rows);
        imported(rows);
      },
    );
  }

  function dismiss() {
    if (busy) return;
    if (failure && checked) refresh();
    close();
  }

  return (
    <Dialog open onOpenChange={(value) => !value && dismiss()}>
      <DialogContent className={report ? "sm:max-w-5xl" : "sm:max-w-xl"} showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{receipt ? "独立隐患登记结果" : "导入独立隐患 CSV"}</DialogTitle>
          <DialogDescription>
            {station.name}（{station.id}） ·{" "}
            {receipt ? "登记快照 · 详情为当前状态 · 周月报按发现日统计" : "登记为待整改，不关联检查。"}
          </DialogDescription>
        </DialogHeader>
        {!checked && (
          <>
            <div className="space-y-2 text-sm leading-relaxed">
              <p className="font-medium">仅限虚构样例，禁止填写真实姓名、地址或现场资料。</p>
              <details className="text-muted-foreground space-y-1">
                <summary className="text-foreground cursor-pointer">样表格式与去重规则</summary>
                <p>七列必填。位置和责任人按“示例区A（虚构）”“示例组A（虚构）”填写，代号用 1 至 12 位大写字母或数字。</p>
                <p>日期格式为 YYYY-MM-DD。发现日不能晚于今天，整改期限不能早于发现日。</p>
                <p>本站同项目部、位置、内容和发现日一致视为重复。</p>
              </details>
            </div>
            <HazardTemplate disabled={busy} />
            <div className="min-w-0 space-y-2">
              <Label htmlFor="hazard-csv">隐患 CSV 文件</Label>
              <Input
                id="hazard-csv"
                type="file"
                accept=".csv,text/csv"
                aria-describedby="hazard-csv-limits"
                disabled={busy || Boolean(failure?.conflict)}
                onChange={(event) => setFile(event.currentTarget.files?.[0])}
              />
              <p id="hazard-csv-limits" className="text-muted-foreground text-sm">
                UTF-8 · 最多 20 条 · 不超过 16 KiB · 跳过空行
              </p>
            </div>
          </>
        )}
        {report && (
          <>
            <p className="text-sm wrap-anywhere">{file?.name}</p>
            <ImportRows report={report} receipt={receipt} openRecord={openRecord} openReport={openReport} />
            {!receipt && ready && !failure && (
              <p className="text-muted-foreground text-sm">
                预检通过，尚未写入。确认后整批登记，按各行发现日期计入本站周月报。
              </p>
            )}
          </>
        )}
        <Failure failure={failure} />
        {retry && (
          <p role="status" className="text-sm">
            尚未核实登记结果。重试将沿用原请求号，不会重复登记。也可关闭并刷新台账核对。
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={dismiss}>
            {receipt ? "返回隐患台账" : cancelText}
          </Button>
          {!receipt && !retry && (checked ?? failure) && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                if (failure?.conflict) refresh();
                reset();
              }}
            >
              重选文件
            </Button>
          )}
          {!checked && !failure?.conflict && (
            <Button disabled={busy || !file} onClick={preview}>
              {busy ? "预检中…" : "预检文件"}
            </Button>
          )}
          {!receipt && ready && (!failure || retry) && (
            <Button disabled={busy} onClick={confirm}>
              {busy ? "登记中…" : confirmText}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
