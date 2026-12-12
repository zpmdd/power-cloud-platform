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

import { useStation } from "../_components/scope";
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

function TemplateButton({ disabled }: { disabled: boolean }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  useEffect(() => {
    if (failure) toast.error(failure.message);
  }, [failure]);
  return (
    <Button
      variant="outline"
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
      {busy ? "下载中…" : "下载 CSV 样表"}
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

function PreviewTable({ report }: { report: Preview }) {
  return (
    <>
      <div role="status" className="space-y-1">
        <p>
          共 {report.total} 行 · 待更新 {report.changed} 行 · 未变更 {report.unchanged} 行 · 错误 {report.invalid} 行
        </p>
        {report.invalid > 0 && <p className="text-destructive">全批暂未写入。请按行号修正后重新预检。</p>}
        {!report.invalid && !report.changed && <p>样表与当前台账一致，无需导入。</p>}
        {!report.invalid && report.changed > 0 && <p>预检通过。确认后将整批更新，未变更的行会跳过。</p>}
      </div>
      <div className="max-h-[40dvh] overflow-auto rounded-lg border">
        <table className="data-table">
          <thead className="bg-background sticky top-0">
            <tr>
              <th>行号</th>
              <th>设备编号</th>
              <th>资产编号</th>
              <th>预检结果</th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((row) => (
              <tr key={row.line}>
                <td>{row.line}</td>
                <td className="max-w-40 [overflow-wrap:anywhere] whitespace-normal">{row.id || "—"}</td>
                <td className="max-w-44 [overflow-wrap:anywhere] whitespace-normal">{row.assetCode || "—"}</td>
                <td className="min-w-36 whitespace-normal">
                  {row.errors.length ? (
                    <span className="text-destructive">{row.errors.join("、")}</span>
                  ) : (
                    <span>{row.changed ? "待更新" : "未变更"}</span>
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
  close: (refresh: boolean) => void;
  reset: () => void;
  showBatches: (id?: string) => void;
};

function ImportDialog({ close, reset, showBatches }: ImportProps) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [file, setFile] = useState<File | undefined>(undefined);
  const [checked, setChecked] = useState<{ csv: string; report: Preview } | undefined>(undefined);
  const path = stationPath(station.id, "assets/register/import");
  const report = checked?.report;
  const dismiss = () => close(Boolean(report && failure));
  const canConfirm =
    role === "operator" &&
    !busy &&
    !failure &&
    report?.stationId === station.id &&
    report.previewId &&
    !report.invalid &&
    report.changed > 0 &&
    report.valid === report.total;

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
        if (
          result.stationId !== station.id ||
          !result.id ||
          result.imported !== report.changed ||
          result.total !== report.total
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
        if (!open && !busy) dismiss();
      }}
    >
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-2xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{report ? "台账导入预检" : "导入台账资料"}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {station.name} · {report ? file?.name : "只更新本站已有设备，整批确认前不会写入。"}
          </DialogDescription>
        </DialogHeader>
        {report ? (
          !failure && <PreviewTable report={report} />
        ) : (
          <div className="space-y-3">
            <p>请下载本站最新样表，可删除无需修改的行。保留表头、设备编号和版本，内部资产编号须在本站唯一。</p>
            <p>日期请用 YYYY-MM-DD，留空会清除原值。仅填写虚构资料，不含真实人员或现场地址。</p>
            <Label htmlFor="register-csv">CSV 样表 · UTF-8 · 最多 100 行数据、24 KiB</Label>
            <Input
              id="register-csv"
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={(event) => setFile(event.target.files?.[0])}
            />
          </div>
        )}
        <Failure failure={failure} onRefresh={reset} />
        {report && failure && <p>请先核对导入记录，再下载最新样表重新预检。</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={dismiss}>
            取消
          </Button>
          {report && !failure && (
            <Button variant="outline" disabled={busy} onClick={reset}>
              重选文件
            </Button>
          )}
          {report && failure && <Button onClick={() => showBatches()}>核对导入记录</Button>}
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
      <TemplateButton disabled={disabled} />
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
