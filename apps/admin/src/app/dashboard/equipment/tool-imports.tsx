import { useState } from "react";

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
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, download, jsonRequest, stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { type Tool, toolStatuses } from "./records";

type Row = Partial<Tool> & { line: number; code: string; name: string; project: string };
type Report = {
  total: number;
  valid: number;
  invalid: number;
  duplicates: number;
  version: string | null;
  rows: (Row & { errors: string[] })[];
};
type Batch = { id: string; at: string; total: number; imported: number };
type BatchDetail = Batch & { rows: (Row & { toolId: string })[] };
type OpenTool = (id: string) => void;

function ImportRows({ rows, openTool }: { rows: Report["rows"] | BatchDetail["rows"]; openTool?: OpenTool }) {
  return (
    <div className="max-h-[44dvh] overflow-auto rounded-lg border">
      <table className="data-table" aria-label={openTool ? "入库时台账" : "逐行预检"}>
        <thead className="bg-popover sticky top-0 z-10">
          <tr>
            <th>行</th>
            <th>编号 / 名称</th>
            <th>项目部 / 状态</th>
            <th>周期 / 上次校验</th>
            <th>{openTool ? "回查" : "预检结果"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.line}>
              <td>{row.line}</td>
              <td className="max-w-44">
                <p className="truncate font-medium" title={row.code}>
                  {row.code || "—"}
                </p>
                <p className="text-muted-foreground truncate text-xs" title={row.name}>
                  {row.name || "—"}
                </p>
                {row.status && (
                  <details className="mt-1 space-y-1 text-xs [overflow-wrap:anywhere] whitespace-normal">
                    <summary className="cursor-pointer text-(--series-primary)">更多字段</summary>
                    <p>规格型号 {row.model || "—"}</p>
                    <p>出厂编号 {row.serialNumber || "—"}</p>
                    <p>存放位置 {row.location || "—"}</p>
                    <p>下次校验 {row.nextCheckDate ?? "—"}</p>
                    <p className="whitespace-pre-wrap">备注 {row.remarks || "—"}</p>
                  </details>
                )}
              </td>
              <td className="max-w-44">
                <p className="truncate" title={row.project}>
                  {row.project || "—"}
                </p>
                <p className="text-muted-foreground text-xs">{row.status && toolStatuses[row.status]}</p>
              </td>
              <td>
                {row.cycleMonths ? `${row.cycleMonths} 个月` : "—"}
                <p className="text-muted-foreground text-xs">{row.lastCheckDate ?? "—"}</p>
              </td>
              <td className="max-w-56 min-w-32 whitespace-normal">
                {"errors" in row &&
                  (row.errors.length ? (
                    <ul className="text-destructive">
                      {row.errors.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                    </ul>
                  ) : (
                    "通过"
                  ))}
                {"toolId" in row && openTool && (
                  <Button variant="ghost" size="sm" onClick={() => openTool(row.toolId)}>
                    当前详情
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

async function readCsv(file: File) {
  if (!file.name.toLowerCase().endsWith(".csv")) throw new ApiError("请选择 CSV 文件。", 400);
  if (file.size === 0 || file.size > 24 * 1024) throw new ApiError("文件不能为空或超过 24 KiB。", 400);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new ApiError("文件读取失败，请选择 UTF-8 编码的 CSV 文件。", 400);
  }
}

function ImportDialog({ close, done }: { close: () => void; done: (batch: Batch) => void }) {
  const { role, station } = useStation();
  const [file, setFile] = useState<File | undefined>(undefined);
  const [checked, setChecked] = useState<{ csv: string; report: Report; notice?: string } | undefined>(undefined);
  const { busy, failure, execute } = useOperation();
  const path = stationPath(station.id, "equipment/imports");
  const report = checked?.report;

  function preview(csv: string, signal: AbortSignal) {
    return jsonRequest<Report>(role, `${path}/preview`, signal, { method: "POST", body: { csv } });
  }

  function inspect(selected?: File) {
    setFile(selected);
    setChecked(undefined);
    if (!selected) return;
    void execute(async (signal) => {
      const csv = await readCsv(selected);
      return { csv, report: await preview(csv, signal) };
    }, setChecked);
  }

  function confirm() {
    if (!checked?.report.version) return;
    const { csv, report } = checked;
    void execute(
      async (signal) => {
        try {
          return await jsonRequest<Batch>(role, `${path}/confirm`, signal, {
            method: "POST",
            body: { csv, version: report.version },
          });
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 409)) throw error;
          return {
            csv,
            report: await preview(csv, signal),
            notice: "本次未入库。台账已变化，已重新预检，请核对结果。",
          };
        }
      },
      (result) => {
        if ("report" in result) setChecked(result);
        else done(result);
      },
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>导入安全工器具</DialogTitle>
          <DialogDescription>
            {station.name} · 本地演示仅使用虚构数据。每批最多 100 条，UTF-8 CSV 文件上限 24 KiB。
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="min-w-44 flex-1 space-y-2">
            <Label htmlFor="tools-csv">选择文件后自动预检</Label>
            <Input
              id="tools-csv"
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={(event) => inspect(event.target.files?.[0])}
            />
          </div>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void execute(
                (signal) => download(role, `${path}/template`, signal, "工器具虚构样表.csv"),
                () => toast.success("已请求下载虚构样表"),
              )
            }
          >
            <Download />
            下载 CSV 样表
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          保留样表列名和顺序。编号在本站内忽略大小写去重，整批通过后才可确认。校验日期按 YYYY-MM-DD 填写或留空。
        </p>
        {checked?.notice && (
          <p role="alert" className="text-destructive">
            {checked.notice}
          </p>
        )}
        {report && (
          <>
            <p role="status" className="font-medium tabular-nums">
              共 {report.total} 条 · 通过 {report.valid} 条 · 错误 {report.invalid} 条（含重号 {report.duplicates} 条）
            </p>
            <ImportRows rows={report.rows} />
          </>
        )}
        <Failure failure={failure} />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          {file && (
            <Button variant="outline" disabled={busy} onClick={() => inspect(file)}>
              重新预检
            </Button>
          )}
          <Button disabled={busy || !report?.version} onClick={confirm}>
            {busy ? "处理中…" : "确认导入"}
            {!busy && report?.version && ` ${report.total} 条`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportHistory({ initial, openTool, close }: { initial: string; openTool: OpenTool; close: () => void }) {
  const { station, role } = useStation();
  const [id, setId] = useState(initial);
  const path = stationPath(station.id, "equipment/imports");
  const batches = useResource<{ items: Batch[] }>(role, id ? null : path);
  const detail = useResource<BatchDetail>(role, id ? `${path}/${id}` : null);
  const batch = detail.data;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{id ? "批次详情" : "工器具导入记录"}</DialogTitle>
          <DialogDescription>
            {station.name} · {id ? "表格保留入库时的内容，当前详情显示最新台账。" : "只列出已确认入库的批次。"}
          </DialogDescription>
        </DialogHeader>
        {id && !batch && <Pending {...detail} />}
        {batch && (
          <>
            <div className="flex flex-wrap items-baseline gap-2 tabular-nums">
              <span className="font-medium">
                已入库 {batch.imported} / {batch.total} 条
              </span>
              <span className="text-muted-foreground text-xs">
                {timestamp(batch.at)} · 批次 {batch.id.slice(0, 12)}
              </span>
            </div>
            <ImportRows rows={batch.rows} openTool={openTool} />
          </>
        )}
        {!id && !batches.data && <Pending {...batches} />}
        {batches.data &&
          (batches.data.items.length ? (
            <div className="max-h-[50dvh] overflow-auto rounded-lg border">
              <table className="data-table" aria-label="历史导入批次">
                <thead>
                  <tr>
                    <th>入库时间</th>
                    <th>批次</th>
                    <th>入库条数</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.data.items.map((entry) => (
                    <tr key={entry.id}>
                      <td>{timestamp(entry.at)}</td>
                      <td>{entry.id.slice(0, 12)}</td>
                      <td>{entry.imported}</td>
                      <td className="text-right">
                        <Button size="sm" variant="ghost" onClick={() => setId(entry.id)}>
                          查看本批
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>本站还没有工器具导入记录</Empty>
          ))}
        <DialogFooter>
          {id && (
            <Button variant="outline" onClick={() => setId("")}>
              全部批次
            </Button>
          )}
          <Button onClick={close}>关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ToolImports({ imported, openTool }: { imported: () => void; openTool: OpenTool }) {
  const { role } = useStation();
  const [upload, setUpload] = useState(false);
  const [history, setHistory] = useState<string | null>(null);
  return (
    <>
      <Button variant="outline" onClick={() => setHistory("")}>
        <History />
        导入记录
      </Button>
      {role === "operator" && (
        <>
          <Button variant="outline" onClick={() => setUpload(true)}>
            <FileUp />
            导入 CSV
          </Button>
          {upload && (
            <ImportDialog
              close={() => setUpload(false)}
              done={(batch) => {
                setUpload(false);
                setHistory(batch.id);
                imported();
                toast.success(`已导入 ${batch.imported} 条工器具记录`);
              }}
            />
          )}
        </>
      )}
      {history !== null && (
        <ImportHistory
          initial={history}
          close={() => setHistory(null)}
          openTool={(id) => {
            setHistory(null);
            openTool(id);
          }}
        />
      )}
    </>
  );
}
