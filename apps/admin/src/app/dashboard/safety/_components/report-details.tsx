import { useState } from "react";

import { ArrowLeft, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";

import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import {
  type Breakdown,
  measures,
  missingTicketFields,
  type SafetyItem,
  type StationItem,
  searchFields,
  statusText,
  ticketState,
} from "./report-metrics";
import { TicketTable } from "./report-tickets";
import { type Kind, type Report, safetyPath } from "./safety";
import { SourceRecord } from "./source-record";

type Props = {
  target: Breakdown;
  report: Report;
  project: string;
  query: string;
  close: () => void;
  openRecord: (kind: Kind, id: string) => void;
};

export function ReportDetails({ target, report, project, query, close, openRecord }: Props) {
  const { station, role } = useStation();
  const [keyword, setKeyword] = useState("");
  const [source, select] = useState<StationItem | undefined>(undefined);
  const { title, date, unit } = measures[target.metric];
  const request = useResource<SafetyItem[]>(
    role,
    "count" in target ? safetyPath(station.id, `stats/details?${query}&metric=${target.metric}`) : null,
  );
  const scopeMismatch = Boolean(project && request.data?.some((row) => row.project !== project));
  const rows = "rows" in target ? target.rows : request.data;
  const count = "count" in target ? target.count : target.rows.length;
  const search = keyword.trim().toLowerCase();
  const results = rows?.filter(
    (row) =>
      !search || searchFields(row).some((value) => typeof value === "string" && value.toLowerCase().includes(search)),
  );
  const ticket = target.metric === "work" || target.metric === "operation";
  const action = ["submissionCount", "returnCount", "closedCount"].includes(target.metric);
  const balance = target.metric === "openAtStart" || target.metric === "openAtEnd";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className={`max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto ${ticket ? "sm:max-w-5xl" : "sm:max-w-3xl"}`}
      >
        <DialogHeader className="pr-6">
          <DialogTitle>
            {title} · {count} {unit}
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed [overflow-wrap:anywhere] tabular-nums">
            {station.name} · {project ? `项目部「${project}」` : "本站全部项目"} · {report.startDate} 至{" "}
            {report.endDate}（北京时间）
            {"count" in target && "。检查与隐患明细按打开时的记录查询，若有变动请刷新报表。"}
          </DialogDescription>
        </DialogHeader>
        {scopeMismatch && <Pending error="明细与所选项目部不符，请重试。" reload={request.reload} />}
        {!scopeMismatch && source && (
          <>
            <Button variant="outline" size="sm" className="justify-self-start" onClick={() => select(undefined)}>
              <ArrowLeft />
              返回明细
            </Button>
            <SourceRecord row={source} />
          </>
        )}
        {!scopeMismatch && !source && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative min-w-0 flex-auto basis-48 sm:max-w-80">
                <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
                <Input
                  type="search"
                  className="pl-8"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  aria-label={`搜索${title}明细`}
                  placeholder={ticket ? "搜索标题、编号、项目部、状态或日期" : "搜索标题、编号或日期"}
                />
              </div>
              {results && (
                <span role="status" className="text-muted-foreground text-xs">
                  共 {results.length} 条明细
                </span>
              )}
            </div>
            {action && (
              <p className="text-muted-foreground text-xs">
                每次操作单独列示。版本对应当次操作，状态和详情展示当前记录。
              </p>
            )}
            {balance && (
              <p className="text-muted-foreground text-xs">
                按当时未销号的隐患列示，发现日可能早于本期。状态展示当前记录。
              </p>
            )}
            {"rows" in target && (
              <p className="text-muted-foreground text-xs">
                本站全范围，含无项目归属记录。
                {ticket && "按归档日列示，含作废留档。完成时间可能在其他周期。"}
                {target.metric === "events" && "按业务日期列示，状态取当前记录。"}
                {target.metric === "patrols" && "按首次派发日列示有效巡检单，含已归档。"}
                {target.metric === "withdrawnPatrols" &&
                  "按首次派发日列示已核撤派原号和留存版本。仅供回查，不计入有效巡检。"}
                {ticket &&
                  target.rows.some((row) => row.kind === "tickets" && missingTicketFields(row)) &&
                  " 当前接口未完整提供项目部、状态或完成时间。"}
                {ticket &&
                  target.rows.some((row) => row.kind === "tickets" && ticketState(row) === "missing") &&
                  " 标为“未提供”的档案状态无法核实。"}
              </p>
            )}
            {rows && rows.length !== count && (
              <p role="alert" className="text-destructive text-sm">
                汇总与明细条数不同，请关闭后刷新报表核对。
              </p>
            )}
            {!results && <Pending {...request} />}
            {results?.length === 0 && (
              <Empty>
                {search ? "没有符合条件的明细" : "本期没有该指标的记录"}
                {search && (
                  <Button size="sm" variant="outline" onClick={() => setKeyword("")}>
                    清除搜索
                  </Button>
                )}
              </Empty>
            )}
            {ticket && results && results.length > 0 && (
              <TicketTable title={title} rows={results.filter((row) => row.kind === "tickets")} select={select} />
            )}
            {!ticket && results && results.length > 0 && (
              <div className="max-h-[58dvh] overflow-auto rounded-lg border">
                <table className="data-table" aria-label={`${title}明细`}>
                  <thead className="bg-card sticky top-0 z-10">
                    <tr>
                      <th>{date}</th>
                      <th>标题 / 编号</th>
                      {"count" in target && <th>项目部</th>}
                      <th>当前状态</th>
                      <th className="text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.map((row) => {
                      const version = "version" in row ? row.version : null;
                      return (
                        <tr key={`${row.kind}-${row.id}-${version}`}>
                          <td className="align-top">{row.date}</td>
                          <td className="max-w-64 min-w-40 [overflow-wrap:anywhere] whitespace-normal">
                            <span className="line-clamp-2">{row.title}</span>
                            <span className="text-muted-foreground text-xs">
                              #{row.id}
                              {version && ` · V${version}`}
                            </span>
                          </td>
                          {"project" in row && (
                            <td className="max-w-36 [overflow-wrap:anywhere] whitespace-normal">
                              {row.project || "未填项目部"}
                            </td>
                          )}
                          <td>{statusText(row)}</td>
                          <td className="text-right">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-(--series-primary)"
                              aria-label={`查看${title}详情 ${row.id}${version ? ` V${version}` : ""}`}
                              onClick={() =>
                                row.kind === "inspections" || row.kind === "hazards"
                                  ? openRecord(row.kind, row.id)
                                  : select(row)
                              }
                            >
                              详情
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
