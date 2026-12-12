import { useState } from "react";

import { ArrowLeft, CalendarCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { FileButton } from "../../_components/controls";
import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { ticketCsvName, types } from "../../tickets/archive-filters";
import {
  completionTime,
  type TicketArchive,
  type TicketRow,
  type TicketType,
  ticketProject,
  ticketState,
  ticketStatus,
} from "./report-metrics";
import type { Report } from "./safety";
import { SourceRecord } from "./source-record";

export function TicketTable({
  title,
  rows,
  select,
  byCompletion = false,
}: {
  title: string;
  rows: TicketRow[];
  select: (row: TicketRow) => void;
  byCompletion?: boolean;
}) {
  const completed = "完成时间（东八区）";
  return (
    <div className="max-h-[58dvh] overflow-auto rounded-lg border">
      <table className="data-table" aria-label={`${title}明细`}>
        <thead className="bg-card sticky top-0 z-10">
          <tr>
            <th>{byCompletion ? completed : "归档日"}</th>
            <th>标题 / 编号</th>
            <th>票种</th>
            <th>项目部</th>
            <th>档案状态</th>
            <th>{byCompletion ? "归档日" : completed}</th>
            <th className="text-right">操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="tabular-nums">{byCompletion ? completionTime(row) : row.date}</td>
              <td className="max-w-64 min-w-36 wrap-anywhere whitespace-normal">
                <div>{row.title}</div>
                <div className="text-muted-foreground text-xs">#{row.id}</div>
              </td>
              <td>{types[row.type]}</td>
              <td className="max-w-40 min-w-28 wrap-anywhere whitespace-normal">{ticketProject(row)}</td>
              <td>{ticketStatus(row)}</td>
              <td className="tabular-nums">{byCompletion ? row.date : completionTime(row)}</td>
              <td className="text-right">
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-(--series-primary)"
                  aria-label={`查看${types[row.type]}档案详情 ${row.id}`}
                  onClick={() => select(row)}
                >
                  查看档案
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const filters = { all: "全部票种", ...types };

function completionIssue(rows: TicketArchive[], stationId: string, type: TicketType | "all", report: Report) {
  if (!Array.isArray(rows)) return "无法核实完成清单的内容。";
  for (const row of rows) {
    if (
      !row ||
      row.stationId !== stationId ||
      (row.type !== "work" && row.type !== "operation") ||
      (type !== "all" && row.type !== type) ||
      typeof row.completedAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/.test(row.completedAt) ||
      !Number.isFinite(Date.parse(row.completedAt)) ||
      row.completedAt.slice(0, 10) < report.startDate ||
      row.completedAt.slice(0, 10) > report.endDate
    )
      return "档案的站点、票种或完成时间与本期不符，无法核实完成清单。";
    const state = ticketState(row);
    if (state === "voided") return "已作废票据仍有完成时间，无法核实完成记录。";
    if (state === "missing") return "清单未提供档案状态，无法核实完成记录。";
    if (state === "unknown") return "清单含未知状态的票据，无法核实完成记录。";
  }
}

function CompletionDetails({ report }: { report: Report }) {
  const { station, role } = useStation();
  const [type, setType] = useState<TicketType | "all">("all");
  const [source, select] = useState<TicketRow>();
  // 完成时间与归档日可以跨期。查询和导出都只限定完成时间和票种。
  const query = new URLSearchParams({ completedFrom: report.startDate, completedTo: report.endDate });
  if (type !== "all") query.set("type", type);
  const path = stationPath(station.id, "tickets");
  const list = useResource<TicketArchive[]>(role, `${path}?${query}`);
  const issue = list.data && completionIssue(list.data, station.id, type, report);
  const rows = issue ? undefined : list.data;
  const unsupported = list.error === "不支持该筛选条件" || list.error === "查询条件无效";
  const error = unsupported ? "当前接口不支持按完成时间查询，归档数量仍按归档日统计。" : list.error;

  if (source)
    return (
      <>
        <Button variant="outline" size="sm" className="justify-self-start" onClick={() => select(undefined)}>
          <ArrowLeft />
          返回清单
        </Button>
        <SourceRecord row={source} />
      </>
    );

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <fieldset aria-label="按完成时间筛选票种" className="bg-muted flex flex-wrap rounded-lg p-0.5">
          {(["all", "work", "operation"] as const).map((value) => (
            <Button
              key={value}
              size="sm"
              aria-pressed={type === value}
              variant={type === value ? "outline" : "ghost"}
              onClick={() => setType(value)}
            >
              {filters[value]}
            </Button>
          ))}
        </fieldset>
        {rows && (
          <span role="status" className="text-muted-foreground text-xs tabular-nums">
            共 {rows.length} 份
            {type === "all" && rows.length > 0 && (
              <>
                {" "}
                · 工作票 {rows.filter((row) => row.type === "work").length} 份 · 操作票{" "}
                {rows.filter((row) => row.type === "operation").length} 份
              </>
            )}
          </span>
        )}
        <div className="ml-auto">
          <FileButton
            key={rows ? query.toString() : "disabled"}
            path={`${path}/export?includeDetails=1&${query}`}
            filename={ticketCsvName(station.id, query, { reportPeriod: report.period })}
            disabled={!rows}
          />
        </div>
      </div>
      {!rows && <Pending error={issue ? `${issue}已停止展示和导出。` : error} reload={list.reload} />}
      {rows?.length === 0 && (
        <Empty>本期没有符合条件的{type === "all" ? "票据" : filters[type]}档案，导出仅含表头。</Empty>
      )}
      {rows && rows.length > 0 && (
        <TicketTable
          title="按完成时间核对两票"
          byCompletion
          rows={rows.map((row) => ({ ...row, kind: "tickets", date: row.archivedOn }))}
          select={select}
        />
      )}
    </>
  );
}

export function CompletionList({ report }: { report: Report }) {
  const { station } = useStation();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 @xl:px-5">
      <span className="text-muted-foreground text-xs">单独核对本期有明确完成时间的档案，可跨归档月份。</span>
      <Dialog>
        <DialogTrigger asChild>
          <Button size="sm" variant="outline">
            <CalendarCheck />
            按完成时间核对两票
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-5xl">
          <DialogHeader className="pr-6">
            <DialogTitle>按完成时间核对两票 · {report.period}</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed wrap-anywhere tabular-nums">
              {station.name} · 全站 · {report.startDate} 至 {report.endDate}（北京时间）
              <br />
              仅列完成时间落在本期的档案，归档日不限。清单按所选票种导出，与归档数量分开核对。
            </DialogDescription>
          </DialogHeader>
          <CompletionDetails report={report} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
