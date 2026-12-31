import { useEffect, useRef, useState } from "react";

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

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import { eventStatuses, eventTypes, type Incident, type Kind, type Tool, toolStatuses } from "./records";

const paths = { events: "equipment/event-imports", tools: "equipment/imports" };
const labels = { events: "不安全事件", tools: "工器具" };
const sampleWarning = "请替换样表中的 2 条虚构示例，未替换的示例也会入账。";
type ToolRow = Partial<Tool> & { line: number; code: string; name: string; project: string };
type EventRow = Pick<Incident, "project" | "occurredAt" | "foundAt" | "description"> & {
  line: number;
  type?: Incident["type"];
  typeLabel?: string;
  status?: Incident["status"];
};
type Report = {
  total: number;
  valid: number;
  invalid: number;
  duplicates: number;
  version: string | null;
  rows: ((ToolRow | EventRow) & { errors: string[] })[];
};
type Batch = { id: string; at: string; total: number; imported: number };
type BatchDetail = Batch & { rows: ((ToolRow & { toolId: string }) | (EventRow & { eventId: string }))[] };
type OpenRecord = (id: string) => void;

function EventCells({ row, saved }: { row: EventRow; saved: boolean }) {
  const typeLabel = row.type ? eventTypes[row.type] : (row.typeLabel ?? "");
  const foundAt = row.foundAt && row.status ? timestamp(row.foundAt) : row.foundAt;
  return (
    <>
      <td className="max-w-44 [overflow-wrap:anywhere] whitespace-normal">
        {row.project || "—"}
        <p className="text-muted-foreground text-xs">{typeLabel || "—"}</p>
      </td>
      <td className="max-w-48 [overflow-wrap:anywhere] whitespace-normal">
        发生 {row.status ? timestamp(row.occurredAt) : row.occurredAt || "—"}
        <p className="text-muted-foreground text-xs">发现 {foundAt ?? "未知"}</p>
        {saved && row.status && <p className="text-muted-foreground text-xs">{eventStatuses[row.status]}</p>}
      </td>
      <td className="max-w-72 min-w-40 [overflow-wrap:anywhere] whitespace-pre-wrap">{row.description || "—"}</td>
    </>
  );
}

function ToolCells({ row }: { row: ToolRow }) {
  return (
    <>
      <td className="max-w-44 min-w-32 wrap-anywhere whitespace-normal">
        <p className="font-medium">{row.code || "—"}</p>
        <p className="text-muted-foreground text-sm">{row.name || "—"}</p>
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
      <td className="max-w-44 min-w-32 wrap-anywhere whitespace-normal">
        <p>{row.project || "—"}</p>
        <p className="text-muted-foreground text-xs">{row.status && toolStatuses[row.status]}</p>
      </td>
      <td>
        {row.cycleMonths ? `${row.cycleMonths} 个月` : "—"}
        <p className="text-muted-foreground text-xs">{row.lastCheckDate ?? "—"}</p>
      </td>
    </>
  );
}

function ImportRows({
  kind,
  rows,
  openRecord,
}: {
  kind: Kind;
  rows: Report["rows"] | BatchDetail["rows"];
  openRecord?: OpenRecord;
}) {
  const events = kind === "events";
  const timeHeading = openRecord ? "发生 / 发现 / 登记状态" : "发生时间 / 发现时间";
  return (
    <div className="max-h-[44dvh] overflow-auto rounded-lg border">
      <table className="data-table" aria-label={openRecord ? "入库时台账" : "逐行预检"}>
        <thead className="bg-popover sticky top-0 z-10">
          <tr>
            <th>行</th>
            <th>{events ? "项目部 / 类型" : "编号 / 名称"}</th>
            <th>{events ? timeHeading : "项目部 / 状态"}</th>
            <th>{events ? "事件描述" : "周期 / 上次校验"}</th>
            <th>{openRecord ? "回查" : "预检结果"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.line}>
              <td>{row.line}</td>
              {"description" in row ? <EventCells row={row} saved={"eventId" in row} /> : <ToolCells row={row} />}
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
                {!("errors" in row) && openRecord && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-haspopup="dialog"
                    aria-label={`第 ${row.line} 行当前详情`}
                    onClick={() => openRecord("eventId" in row ? row.eventId : row.toolId)}
                  >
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

export function ImportPreview({ kind, report }: { kind: Kind; report?: Report }) {
  const summary = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (report) resumeTaskFocus(summary.current);
  }, [report]);
  if (!report) return null;
  return (
    <>
      <p ref={summary} tabIndex={-1} role="status" className="font-medium tabular-nums">
        共 {report.total} 条 · 通过 {report.valid} 条 · 错误 {report.invalid} 条（含
        {kind === "events" ? "重复" : "重号"} {report.duplicates} 条）
      </p>
      <ImportRows kind={kind} rows={report.rows} />
    </>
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

function ImportDialog({ kind, close, done }: { kind: Kind; close: () => void; done: (batch: BatchDetail) => void }) {
  const { role, station } = useStation();
  const [file, setFile] = useState<File | undefined>(undefined);
  const [checked, setChecked] = useState<{ csv: string; report: Report; notice?: string } | undefined>(undefined);
  const { busy, failure, execute } = useOperation();
  const path = stationPath(station.id, paths[kind]);
  const events = kind === "events";
  const report = checked?.report;
  const sampleHintId = `${kind}-csv-hint`;
  const feedback = failure?.message.includes("表头不符")
    ? {
        ...failure,
        message: `首行表头不符。请下载上方的${labels[kind]} CSV 样表，保留原 ${events ? 4 : 10} 列的列名和顺序，替换示例行后重新选择文件。`,
      }
    : failure;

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
          return await jsonRequest<BatchDetail>(role, `${path}/confirm`, signal, {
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
      <DialogContent className="sm:max-w-4xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{events ? "导入不安全事件" : "导入安全工器具"}</DialogTitle>
          <DialogDescription>{station.name} · 仅限虚构数据 · UTF-8 CSV · 最多 100 条 · 不超过 24 KiB</DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="min-w-44 flex-1 space-y-2">
            <Label htmlFor={`${kind}-csv`}>CSV 文件（自动预检）</Label>
            <Input
              id={`${kind}-csv`}
              aria-describedby={sampleHintId}
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={(event) => inspect(event.target.files?.[0])}
            />
          </div>
          <Button
            variant="outline"
            className="max-w-full"
            aria-describedby={sampleHintId}
            disabled={busy}
            onClick={() =>
              void execute(
                (signal) => download(role, `${path}/template`, signal, `${station.id}-${labels[kind]}虚构样表.csv`),
                () => toast.success(`已请求下载${labels[kind]} CSV 样表`, { description: sampleWarning }),
              )
            }
          >
            <Download />
            下载 CSV 样表
          </Button>
        </div>
        <div className="text-muted-foreground space-y-2 text-sm">
          <p id={sampleHintId}>
            <strong className="text-foreground font-medium">{sampleWarning}</strong>
          </p>
          <details className="space-y-1">
            <summary className="text-foreground cursor-pointer">样表格式与去重规则</summary>
            {events ? (
              <>
                <p>
                  保留样表 4 列的列名和顺序。时间按东八区 YYYY-MM-DD HH:mm 填写，类型可填
                  {Object.values(eventTypes).join("、")}。
                </p>
                <p>选填第 5 列“发现时间”，不得早于发生时间，缺省记为未知。</p>
                <p>事故类别不导入，仅可在流转前补充。</p>
                <p>本站项目部、类型、发生时间和描述均相同的事件视为重复。整批通过后才可确认。</p>
                <p>新事件均为“已登记”，不导入完成时间或处理记录，定位到首条事件发生月。</p>
              </>
            ) : (
              <p>
                保留样表列名和顺序。编号在本站内忽略大小写去重，整批通过后才可确认。校验日期按 YYYY-MM-DD 填写或留空。
              </p>
            )}
          </details>
        </div>
        {checked?.notice && (
          <p role="alert" className="text-destructive">
            {checked.notice}
          </p>
        )}
        <ImportPreview kind={kind} report={report} />
        <Failure failure={feedback} />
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

// “当前详情”替换批次窗，关闭详情时原行已卸载，需保留最初的常驻入口。
export function importHistoryEntry(initial: string, trigger: HTMLButtonElement | null) {
  return { initial, onCloseAutoFocus: (event: Event) => restoreButtonFocus(trigger, event) };
}

function ImportHistory({
  kind,
  initial,
  onCloseAutoFocus,
  openRecord,
  close,
}: ReturnType<typeof importHistoryEntry> & {
  kind: Kind;
  openRecord: OpenRecord;
  close: () => void;
}) {
  const { station, role } = useStation();
  const [id, setId] = useState(initial);
  const openingRecord = useRef<boolean>(false);
  const path = stationPath(station.id, paths[kind]);
  const batches = useResource<{ items: Batch[] }>(role, id ? null : path);
  const detail = useResource<BatchDetail>(role, id ? `${path}/${id}` : null);
  const batch = detail.data;

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent
        className="sm:max-w-4xl"
        onCloseAutoFocus={(event) => {
          if (openingRecord.current) event.preventDefault();
          else onCloseAutoFocus(event);
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {labels[kind]}
            {id ? "批次详情" : "导入记录"}
          </DialogTitle>
          <DialogDescription>{id ? "表中为入库时的记录，详情显示最新台账。" : "仅含已入库批次。"}</DialogDescription>
        </DialogHeader>
        {id && !batch && <Pending {...detail} />}
        {batch && (
          <>
            <div className="flex flex-wrap items-baseline gap-2 tabular-nums">
              <span className="font-medium">
                已入库 {batch.imported} / {batch.total} 条
              </span>
              <span className="text-muted-foreground text-sm wrap-anywhere">
                {timestamp(batch.at)} · 批次 {batch.id}
              </span>
            </div>
            <ImportRows
              kind={kind}
              rows={batch.rows}
              openRecord={(recordId) => {
                openingRecord.current = true;
                openRecord(recordId);
              }}
            />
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
                    <th className="text-right">入库条数</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.data.items.map((entry) => (
                    <tr key={entry.id}>
                      <td>{timestamp(entry.at)}</td>
                      <td className="min-w-32 wrap-anywhere whitespace-normal">{entry.id}</td>
                      <td className="text-right">{entry.imported}</td>
                      <td className="text-right">
                        <Button size="sm" variant="ghost" onClick={() => setId(entry.id)}>
                          查看
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>本站还没有{labels[kind]}导入记录</Empty>
          ))}
        <DialogFooter>
          {id && (
            <Button variant="outline" onClick={() => setId("")}>
              全部批次
            </Button>
          )}
          <Button variant="outline" onClick={close}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RecordImports({
  kind,
  imported,
  openRecord,
}: {
  kind: Kind;
  imported: (month?: string) => void;
  openRecord: (id: string, onCloseAutoFocus: (event: Event) => void) => void;
}) {
  const { role } = useStation();
  const importButton = useRef<HTMLButtonElement>(null);
  const [upload, setUpload] = useState(false);
  const [history, setHistory] = useState<ReturnType<typeof importHistoryEntry> | null>(null);
  return (
    <>
      <Button
        variant="outline"
        aria-haspopup="dialog"
        onClick={(event) => setHistory(importHistoryEntry("", event.currentTarget))}
      >
        <History />
        {kind === "events" ? "事件导入记录" : "导入记录"}
      </Button>
      {role === "operator" && (
        <>
          <Button ref={importButton} variant="outline" aria-haspopup="dialog" onClick={() => setUpload(true)}>
            <FileUp />
            {kind === "events" ? "导入事件 CSV" : "导入 CSV"}
          </Button>
          {upload && (
            <ImportDialog
              kind={kind}
              close={() => setUpload(false)}
              done={(batch) => {
                setUpload(false);
                setHistory(importHistoryEntry(batch.id, importButton.current));
                const first = batch.rows[0];
                imported(first && "eventId" in first ? first.occurredAt.slice(0, 7) : undefined);
                toast.success(`已导入 ${batch.imported} 条${labels[kind]}记录`);
              }}
            />
          )}
        </>
      )}
      {history && (
        <ImportHistory
          {...history}
          kind={kind}
          close={() => setHistory(null)}
          openRecord={(id) => {
            setHistory(null);
            openRecord(id, history.onCloseAutoFocus);
          }}
        />
      )}
    </>
  );
}
