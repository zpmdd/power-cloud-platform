import { useEffect, useRef, useState } from "react";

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
import { useOperation } from "@/hooks/use-resource";
import { download, isSnapshot } from "@/lib/api";

import { useStation } from "../../_components/scope";
import { StatisticsChart } from "../../_components/statistics-chart";
import { completionTime } from "./hazard-ledger";
import { measures, type SafetyMetric } from "./report-metrics";
import { type Report, safetyPath } from "./safety";

const tickets = ["电气第一种工作票", "电气第二种工作票", "风机工作票"] as const;
const weekTickets = [...tickets, "操作票"] as const;
const accidents = ["person", "equipment", "traffic", "fire"] as const;
type TicketStat = { count: number; judged: number; qualified: number | null; rate: string | null };

export type ProjectRow = Pick<Report, SafetyMetric> & {
  project: string;
  productionDepartment?: string | null;
  accidentCounts?: Partial<Record<(typeof accidents)[number], number>>;
  ticketCounts?: Partial<Record<(typeof tickets)[number], TicketStat>>;
  operationTickets?: TicketStat | null;
  inspectors: string[];
  problemCount?: number | null;
  problemReports?: number;
  rectifiedCount?: number | null;
  rectifiedReports?: number;
  hazardCompletions?: { id: string; completedAt: string }[];
  missingInspector: boolean;
  linkedCount: number;
  linkedClosed: number;
  eventCounts: Record<"person" | "equipment" | "fire", number> | null;
  snapshot: string;
};
export type ProjectData = Pick<Report, "stationId" | "periodType" | "period" | "startDate" | "endDate"> & {
  organization?: { productionDepartment: string; project: string } | null;
  ticketColumns?: typeof weekTickets;
  rows: ProjectRow[];
  snapshot: string;
};
const metrics: SafetyMetric[] = [
  "inspectionCount",
  "hazardCount",
  "submissionCount",
  "returnCount",
  "closedCount",
  "openAtStart",
  "openAtEnd",
];
const missing = "未采集";
const projectName = (row: ProjectRow) => (row.project ? `「${row.project}」` : "未填项目部");

const count = (n: number) => Number.isSafeInteger(n) && n >= 0;

function validTicket(stat: TicketStat | undefined) {
  return (
    stat &&
    count(stat.count) &&
    stat.count > 0 &&
    count(stat.judged) &&
    stat.judged <= stat.count &&
    (stat.judged === 0
      ? stat.rate === null && stat.qualified === null
      : stat.qualified !== null &&
        count(stat.qualified) &&
        stat.qualified <= stat.judged &&
        typeof stat.rate === "string" &&
        /^\d{1,3}\.\d{2}$/.test(stat.rate) &&
        // 百分比保留两位小数，按半个末位核对分子分母。
        Math.abs(Number(stat.rate.replace(".", "")) * stat.judged - 10000 * stat.qualified) * 2 <= stat.judged)
  );
}

function validSources(row: ProjectRow, { organization: org, ticketColumns }: ProjectData) {
  const department = org && row.project === org.project ? org.productionDepartment : null;
  if ((row.productionDepartment ?? null) !== department) return false;
  const { ticketCounts, accidentCounts, operationTickets } = row;
  if (ticketColumns) {
    if (operationTickets !== null && (!row.project.trim() || !validTicket(operationTickets))) return false;
  } else if (operationTickets !== undefined) return false;
  if (!ticketColumns && org === undefined && ticketCounts === undefined && accidentCounts === undefined) return true;
  return (
    ticketCounts &&
    typeof ticketCounts === "object" &&
    !Array.isArray(ticketCounts) &&
    accidentCounts &&
    typeof accidentCounts === "object" &&
    !Array.isArray(accidentCounts) &&
    Object.entries(ticketCounts).every(
      ([name, stat]) => row.project.trim() && tickets.some((t) => t === name) && validTicket(stat),
    ) &&
    Object.entries(accidentCounts).every(
      ([name, n]) => row.project.trim() && accidents.some((a) => a === name) && count(n) && n > 0,
    )
  );
}

function validReports(row: ProjectRow, data: ProjectData) {
  function validQuantity(value?: number | null, reports?: number) {
    if (reports === undefined) return value === undefined;
    return (
      count(reports) &&
      reports <= row.inspectionCount &&
      (reports === 0 ? value === null : typeof value === "number" && count(value))
    );
  }
  const times = row.hazardCompletions;
  return (
    validQuantity(row.problemCount, row.problemReports) &&
    validQuantity(row.rectifiedCount, row.rectifiedReports) &&
    (times === undefined ||
      (Array.isArray(times) &&
        times.every((item) => {
          if (!item || typeof item.id !== "string" || !item.id) return false;
          const day = completionTime(item).slice(0, 10);
          return data.startDate <= day && day <= data.endDate;
        }) &&
        new Set(times.map((item) => item.id)).size === times.length))
  );
}

export function validProjectRows(data: ProjectData) {
  const { organization: org, ticketColumns } = data;
  return (
    isSnapshot(data.snapshot) &&
    (ticketColumns === undefined ||
      (data.periodType === "week" &&
        Array.isArray(ticketColumns) &&
        ticketColumns.length === weekTickets.length &&
        weekTickets.every((name, i) => ticketColumns[i] === name))) &&
    (org == null ||
      (typeof org.project === "string" &&
        org.project.trim() &&
        typeof org.productionDepartment === "string" &&
        org.productionDepartment.trim())) &&
    Array.isArray(data.rows) &&
    data.rows.every(
      (row) =>
        row &&
        typeof row.project === "string" &&
        validSources(row, data) &&
        validReports(row, data) &&
        isSnapshot(row.snapshot) &&
        Array.isArray(row.inspectors) &&
        row.inspectors.every((name) => typeof name === "string" && name.trim()) &&
        typeof row.missingInspector === "boolean" &&
        (row.eventCounts === null ||
          (row.eventCounts &&
            [row.eventCounts.person, row.eventCounts.equipment, row.eventCounts.fire].every(count))) &&
        metrics.every((key) => count(row[key])) &&
        row.openAtStart + row.hazardCount - row.closedCount === row.openAtEnd &&
        count(row.linkedCount) &&
        count(row.linkedClosed) &&
        row.linkedClosed <= row.linkedCount &&
        row.linkedCount <= row.hazardCount,
    ) &&
    new Set(data.rows.map((row) => row.project)).size === data.rows.length
  );
}

export function ReportDownload({ data, row }: { data: ProjectData; row?: ProjectRow }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation({ readOnly: true });
  const snapshot = row?.snapshot ?? data.snapshot;
  const query = new URLSearchParams({ [data.periodType]: data.period, snapshot });
  if (row?.project) query.set("project", row.project);
  else if (row) query.set("unassigned", "1");
  if (row?.productionDepartment) query.set("productionDepartment", row.productionDepartment);
  useEffect(() => {
    if (failure) toast.error(failure.message);
  }, [failure]);
  const label = `导出${row ? projectName(row) : "全部项目"} · ${data.period} CSV`;
  const filename = `电力云平台-安全管理${data.periodType === "week" ? "周报" : "月报"}-${station.id}-${data.period}-${snapshot.slice(0, 12)}-虚构.csv`;
  return (
    <Button
      type="button"
      title={failure?.conflict ? "版本已变更，请重新搜索" : label}
      aria-label={label}
      size="sm"
      variant={data.periodType === "week" ? "outline" : "ghost"}
      disabled={busy || station.id !== data.stationId || failure?.conflict}
      onClick={() => {
        void execute(
          (signal) => download(role, safetyPath(station.id, `project-report/export?${query}`), signal, filename),
          () => toast.success("已请求下载项目报表"),
        );
      }}
    >
      {data.periodType === "week" && <Download />}导出
      {failure && (
        <span role="alert" className="sr-only">
          {failure.message}
        </span>
      )}
    </Button>
  );
}

export function ReportBasis({ ticketColumns }: Pick<ProjectData, "ticketColumns">) {
  return (
    <div className="text-muted-foreground space-y-2 text-sm leading-relaxed">
      <p>事故按项目、发生日和自述类别计数，未登记不补零。事件类型另列。</p>
      {ticketColumns ? (
        <>
          <p>工作票按细类、操作票按主类。本周归档的同一票号计一次，含作废留档。未填项目部的票不分摊。</p>
          <p>数量含未判定票。合格率为合格份数除以已判定份数。无档案标为“未采集”，均未判定时合格率标为“未提供”。</p>
        </>
      ) : (
        <p>工作票按归档日和票种计份，含作废留档。合格率仅统计已判定票。</p>
      )}
      <p>发现问题、整改按项目和实际检查日累计已填项数，空值不计。关联隐患与销号另计。</p>
      <p>隐患按最近提交的自述完成日（北京时间）列示，退回后保留至重提。完成不代表复查通过。</p>
    </div>
  );
}

function Source({
  label,
  count,
  value,
  coverage,
}: {
  label: string;
  count?: number;
  value?: number | null;
  coverage?: string;
}) {
  return (
    <td>
      {value ?? missing}
      {coverage && <div className="text-muted-foreground mt-1 text-xs">{coverage}</div>}
      <div className="text-muted-foreground mt-1 text-xs">
        {label} {count ?? missing}
      </div>
    </td>
  );
}

function BreakdownTable({ rows, ticketColumns }: Pick<ProjectData, "rows" | "ticketColumns">) {
  const columns = ticketColumns ?? tickets;
  const completions = rows.flatMap((row) =>
    (row.hazardCompletions ?? []).map((item) => ({ ...item, project: projectName(row) })),
  );
  return (
    <div className="overflow-x-auto">
      <table
        className="data-table text-center tabular-nums [&_td]:min-w-20 [&_td]:whitespace-normal [&_th]:border-r [&_th]:text-center [&_th]:whitespace-normal"
        aria-label="按项目分项统计"
      >
        <thead>
          <tr>
            <th rowSpan={3}>生产部</th>
            <th rowSpan={3}>项目部</th>
            <th colSpan={4} scope="colgroup">
              不安全事件
            </th>
            <th colSpan={3} scope="colgroup">
              安全生产检查情况
            </th>
            <th colSpan={columns.length * 2} scope="colgroup">
              两票执行情况
            </th>
          </tr>
          <tr>
            {[
              "人身事故（次）",
              "设备事故（次）",
              "交通事故（次）",
              "火灾事故（次）",
              "检查人员",
              "发现问题数量",
              "整改数量",
            ].map((name) => (
              <th key={name} rowSpan={2}>
                {name}
              </th>
            ))}
            {columns.map((name) => (
              <th key={name} colSpan={2}>
                {name}
              </th>
            ))}
          </tr>
          <tr>
            {columns.flatMap((name) => [
              <th key={`${name}数量`}>数量（份）</th>,
              <th key={`${name}合格率`}>合格率（%）</th>,
            ])}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.snapshot}>
              <td className="max-w-52 wrap-anywhere whitespace-normal">{row.productionDepartment ?? missing}</td>
              <td className="max-w-52 wrap-anywhere whitespace-normal">{projectName(row)}</td>
              <Source label="人身事件" count={row.eventCounts?.person} value={row.accidentCounts?.person} />
              <Source label="设备事件" count={row.eventCounts?.equipment} value={row.accidentCounts?.equipment} />
              <td>{row.accidentCounts?.traffic ?? missing}</td>
              <Source label="火灾事件" count={row.eventCounts?.fire} value={row.accidentCounts?.fire} />
              <td className="max-w-52 wrap-anywhere whitespace-normal">
                {row.inspectors.join("、") || missing}
                {row.inspectors.length > 0 && row.missingInspector && "（部分未采集）"}
              </td>
              <Source
                label="关联隐患"
                count={row.linkedCount}
                value={row.problemCount}
                coverage={
                  row.problemReports !== undefined && row.inspectionCount
                    ? `已填 ${row.problemReports} / 实检 ${row.inspectionCount} 次`
                    : undefined
                }
              />
              <Source
                label="其中销号"
                count={row.linkedClosed}
                value={row.rectifiedCount}
                coverage={
                  row.rectifiedReports !== undefined && row.inspectionCount
                    ? `已填 ${row.rectifiedReports} / 实检 ${row.inspectionCount} 次`
                    : undefined
                }
              />
              {columns.flatMap((name) => {
                const operation = name === "操作票";
                const stat = operation ? row.operationTickets : row.ticketCounts?.[name];
                const rate = stat?.rate ? `${stat.rate}%` : "未提供";
                return [
                  <td key={`${name}数量`}>{stat?.count ?? missing}</td>,
                  <td key={`${name}合格率`}>
                    {stat ? rate : missing}
                    {stat && (
                      <div className="text-muted-foreground mt-1 text-xs">
                        {stat.judged > 0 && (
                          <div>
                            合格 {stat.qualified} / 已判定 {stat.judged}
                          </div>
                        )}
                        {stat.count > stat.judged && (
                          <div>
                            {operation && stat.judged === 0 && "已判定 0 份，"}未提供 {stat.count - stat.judged} 份
                          </div>
                        )}
                      </div>
                    )}
                  </td>,
                ];
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {completions.length > 0 && (
        <details className="border-t p-3 text-sm">
          <summary className="cursor-pointer font-medium">本期隐患实际完成时间（自述）</summary>
          <ul className="mt-2 max-h-56 divide-y overflow-y-auto text-xs">
            {completions.map((item) => (
              <li key={item.id} className="flex flex-wrap gap-x-3 py-2 wrap-anywhere">
                <time dateTime={item.completedAt} className="tabular-nums">
                  {completionTime(item)}
                </time>
                <span>{item.project}</span>
                <span>#{item.id}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

const hazardMetrics = ["openAtStart", "hazardCount", "closedCount", "openAtEnd"] as const;

export function ProjectHazards({ rows }: { rows: ProjectRow[] }) {
  if (!rows.length) return null;
  return (
    <div className="min-w-0 border-b [&>figure]:rounded-none [&>figure]:border-0">
      <StatisticsChart
        title="项目部隐患变化"
        kind={rows.length === 1 ? "horizontal" : "bar"}
        unit={measures.hazardCount.unit}
        series={hazardMetrics.map((key) => measures[key].title)}
        data={rows.map((row) => ({ label: projectName(row), values: hazardMetrics.map((key) => row[key]) }))}
      />
    </div>
  );
}

export function ProjectTable({ data, rows }: { data: ProjectData; rows: ProjectRow[] }) {
  const [detail, select] = useState<ProjectRow>();
  const title = useRef<HTMLHeadingElement>(null);
  if (data.periodType === "week") return <BreakdownTable rows={rows} ticketColumns={data.ticketColumns} />;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="data-table" aria-label="安全管理月报清单">
          <thead>
            <tr>
              <th>生产部</th>
              <th>项目部</th>
              <th>年月</th>
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.snapshot}>
                <td className="max-w-72 wrap-anywhere whitespace-normal">{row.productionDepartment ?? missing}</td>
                <td className="max-w-72 wrap-anywhere whitespace-normal">{projectName(row)}</td>
                <td>{data.period}</td>
                <td>
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`查看${projectName(row)}月报`}
                      title="查看月报"
                      onClick={() => select(row)}
                    >
                      查看
                    </Button>
                    <ReportDownload data={data} row={row} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {detail && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) select(undefined);
          }}
        >
          <DialogContent
            className="sm:max-w-5xl"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              title.current?.focus({ preventScroll: true });
            }}
          >
            <DialogHeader>
              <DialogTitle ref={title} tabIndex={-1}>
                安全管理月报 · {data.period}
              </DialogTitle>
              <DialogDescription>
                {projectName(detail)} · {data.startDate} 至 {data.endDate}
              </DialogDescription>
            </DialogHeader>
            <BreakdownTable rows={[detail]} />
            <dl className="bg-border grid gap-px overflow-hidden rounded-lg border sm:grid-cols-3">
              {metrics.map((key) => (
                <div key={key} className="bg-background p-3">
                  <dt className="text-muted-foreground text-sm">
                    {measures[key].title} · {measures[key].date}
                  </dt>
                  <dd className="mt-1 font-medium tabular-nums">
                    {detail[key]} {measures[key].unit}
                  </dd>
                </div>
              ))}
            </dl>
            <details className="space-y-2 text-sm">
              <summary className="cursor-pointer">统计口径</summary>
              <p className="wrap-anywhere">
                {data.stationId} · 版本 {detail.snapshot.slice(0, 12)}
              </p>
              <ReportBasis />
            </details>
            <DialogFooter showCloseButton />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
