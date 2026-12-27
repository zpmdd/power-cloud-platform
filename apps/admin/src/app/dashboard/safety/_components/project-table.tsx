import { useEffect, useState } from "react";

import { Download, Eye } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useOperation } from "@/hooks/use-resource";
import { download, isSnapshot } from "@/lib/api";

import { useStation } from "../../_components/scope";
import { measures, type SafetyMetric } from "./report-metrics";
import { type Report, safetyPath } from "./safety";

export type ProjectRow = Pick<Report, SafetyMetric> & {
  project: string;
  inspectors: string[];
  missingInspector: boolean;
  linkedCount: number;
  linkedClosed: number;
  eventCounts: Record<"person" | "equipment" | "fire", number> | null;
  snapshot: string;
};
export type ProjectData = Pick<Report, "stationId" | "periodType" | "period" | "startDate" | "endDate"> & {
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
const tickets = ["电气第一种工作票", "电气第二种工作票", "风机工作票"];
const missing = "未采集";
const projectName = (row: ProjectRow) => (row.project ? `「${row.project}」` : "未填项目部");

export function validProjectRows(data: ProjectData) {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  return (
    isSnapshot(data.snapshot) &&
    Array.isArray(data.rows) &&
    data.rows.every(
      (row) =>
        row &&
        typeof row.project === "string" &&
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
      size={data.periodType === "week" ? "sm" : "icon-sm"}
      variant={data.periodType === "week" ? "outline" : "ghost"}
      disabled={busy || station.id !== data.stationId || failure?.conflict}
      onClick={() => {
        void execute(
          (signal) => download(role, safetyPath(station.id, `project-report/export?${query}`), signal, filename),
          () => toast.success("已请求下载项目报表"),
        );
      }}
    >
      <Download />
      {data.periodType === "week" && "导出"}
      {failure && (
        <span role="alert" className="sr-only">
          {failure.message}
        </span>
      )}
    </Button>
  );
}

function Source({ label, count }: { label: string; count?: number }) {
  return (
    <td>
      {missing}
      <div className="text-muted-foreground mt-1 text-xs">
        {label} {count ?? missing}
      </div>
    </td>
  );
}

function BreakdownTable({ rows }: { rows: ProjectRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table
        className="data-table min-w-max text-center tabular-nums [&_th]:border-r [&_th]:text-center"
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
            <th colSpan={6} scope="colgroup">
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
            {tickets.map((name) => (
              <th key={name} colSpan={2}>
                {name}
              </th>
            ))}
          </tr>
          <tr>
            {tickets.flatMap((name) => [
              <th key={`${name}数量`}>数量（份）</th>,
              <th key={`${name}合格率`}>合格率（%）</th>,
            ])}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.snapshot}>
              <td>{missing}</td>
              <td className="max-w-52 wrap-anywhere whitespace-normal">{projectName(row)}</td>
              <Source label="人身事件" count={row.eventCounts?.person} />
              <Source label="设备事件" count={row.eventCounts?.equipment} />
              <td>{missing}</td>
              <Source label="火灾事件" count={row.eventCounts?.fire} />
              <td className="max-w-52 wrap-anywhere whitespace-normal">
                {row.inspectors.join("、") || missing}
                {row.inspectors.length > 0 && row.missingInspector && "（部分未采集）"}
              </td>
              <Source label="关联隐患" count={row.linkedCount} />
              <Source label="其中销号" count={row.linkedClosed} />
              {tickets.flatMap((name) => [
                <td key={`${name}数量`}>{missing}</td>,
                <td key={`${name}合格率`}>{missing}</td>,
              ])}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ProjectTable({ data, rows }: { data: ProjectData; rows: ProjectRow[] }) {
  const [detail, select] = useState<ProjectRow>();
  if (data.periodType === "week") return <BreakdownTable rows={rows} />;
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
                <td>{missing}</td>
                <td className="max-w-72 wrap-anywhere whitespace-normal">{projectName(row)}</td>
                <td>{data.period}</td>
                <td>
                  <div className="flex justify-end">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`查看${projectName(row)}月报`}
                      title="查看月报"
                      onClick={() => select(row)}
                    >
                      <Eye />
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
          <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-5xl">
            <DialogHeader>
              <DialogTitle>安全管理月报 · {data.period}</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {data.stationId} · {projectName(detail)} · {data.startDate} 至 {data.endDate} · 版本{" "}
                {detail.snapshot.slice(0, 12)} · 虚构演示
              </DialogDescription>
            </DialogHeader>
            <BreakdownTable rows={[detail]} />
            <p className="text-muted-foreground text-xs">
              事件按发生日统计，关联隐患限本期实检且本期发现，其中销号限本期复查销号。事故认定与票据合格判定未采集。
            </p>
            <dl className="grid gap-3 sm:grid-cols-3">
              {metrics.map((key) => (
                <div key={key} className="rounded-md border p-3">
                  <dt className="text-muted-foreground text-xs">
                    {measures[key].title} · {measures[key].date}
                  </dt>
                  <dd className="mt-1 font-medium tabular-nums">
                    {detail[key]} {measures[key].unit}
                  </dd>
                </div>
              ))}
            </dl>
            <Button className="justify-self-end" variant="outline" onClick={() => select(undefined)}>
              关闭
            </Button>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
