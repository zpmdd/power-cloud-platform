import { Archive, ClipboardCheck, ClipboardList, CornerUpLeft } from "lucide-react";

import { monthLabel, number, statusNames } from "@/lib/power";

import { Empty } from "../_components/state";
import { inspectionScope, type Report, type Summary, statusColor, statuses } from "./inspection";

function percent(rate: number | null) {
  return rate === null ? "—" : `${rate.toFixed(2)}%`;
}

export function Overview({ summary }: { summary: Summary }) {
  const { total, byStatus, executedCount, executionRate, archiveRate, returnedTaskCount, returnCount } = summary;
  const metrics = [
    { label: "巡检任务", icon: ClipboardList, count: total, detail: "项有效任务" },
    { label: "已执行", icon: ClipboardCheck, count: executedCount, detail: `执行率 ${percent(executionRate)}` },
    { label: "已归档", icon: Archive, count: byStatus.archived, detail: `归档率 ${percent(archiveRate)}` },
    {
      label: "累计退回",
      icon: CornerUpLeft,
      count: returnCount,
      detail: `次 · 曾退回 ${number(returnedTaskCount)} 项`,
    },
  ];
  return (
    <section className="panel overflow-hidden tabular-nums" aria-label="巡检任务统计">
      <dl className="grid grid-cols-2 @4xl:grid-cols-4">
        {metrics.map(({ label, icon: Icon, count, detail }) => (
          <div
            key={label}
            className="min-w-0 space-y-2 p-4 not-last:border-r @max-4xl:nth-[-n+2]:border-b @max-4xl:nth-[2]:border-r-0 @xl:px-5"
          >
            <dt className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm font-medium">
              <Icon className="size-4" />
              {label}
            </dt>
            <dd className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-[clamp(1.25rem,2.1cqi,1.75rem)] leading-tight font-semibold tracking-tight">
                {number(count)}
              </span>
              <span className="text-muted-foreground text-xs">{detail}</span>
            </dd>
          </div>
        ))}
      </dl>
      <div className="space-y-3 border-t px-4 py-3.5 @xl:px-5">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <h2 className="font-medium">当前状态</h2>
          <span>{inspectionScope(summary)}</span>
          {statuses.map((status) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <span className={`size-2 rounded-full ${statusColor[status]}`} aria-hidden />
              <span className="text-muted-foreground">{statusNames[status]}</span>
              <strong className="font-medium">{number(byStatus[status])}</strong>
            </span>
          ))}
        </div>
        <div
          className="bg-muted flex h-2.5 origin-left overflow-hidden rounded-sm motion-safe:transition-transform motion-safe:duration-300 motion-safe:starting:scale-x-0"
          aria-hidden
        >
          {total > 0 &&
            statuses.map((status) => (
              <span
                key={status}
                className={`motion-safe:transition-[width] motion-safe:duration-300 ${statusColor[status]}`}
                style={{ width: `${(byStatus[status] / total) * 100}%` }}
              />
            ))}
        </div>
      </div>
    </section>
  );
}

export function RateCell({ count, rate, color }: { count: number; rate: number | null; color: string }) {
  return (
    <td>
      <div className="min-w-28 space-y-1.5 tabular-nums">
        <div className="flex justify-between gap-2">
          <span>{number(count)} 项</span>
          <span className="font-medium">{percent(rate)}</span>
        </div>
        <div aria-hidden className="bg-muted h-1.5 overflow-hidden rounded-sm">
          {rate !== null && (
            <div
              className={`h-full origin-left motion-safe:transition-[scale,width] motion-safe:duration-300 motion-safe:starting:scale-x-0 ${color}`}
              style={{ width: `${rate}%` }}
            />
          )}
        </div>
      </div>
    </td>
  );
}

function Breakdown({ monthly, rows }: { monthly: boolean; rows: Report["byPlan"] | Report["byMonth"] }) {
  const split = rows.some((row) => row.issuedCount !== undefined);
  const title = monthly ? "按派单月份统计" : "按巡检方案统计";
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3.5 @xl:px-5">
        <h2 className="panel-title">{title}</h2>
        <span className="text-muted-foreground text-xs">
          {monthly ? "仅列出有匹配任务的月份" : "无匹配任务的方案仍列出，执行率和归档率显示为「—」"}
        </span>
      </div>
      {rows.length === 0 ? (
        <Empty>{monthly ? "查询范围内没有派单记录" : "暂无巡检方案"}</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table text-right @max-5xl:[&_td]:px-2 @max-5xl:[&_th]:px-2" aria-label={title}>
            <thead>
              <tr>
                <th className="bg-muted sticky left-0 text-left">{monthly ? "派单月份" : "巡检方案"}</th>
                <th>有效任务数</th>
                {split && (
                  <>
                    <th>累计派发</th>
                    <th>已核撤派</th>
                  </>
                )}
                <th>已执行 / 执行率</th>
                <th>已归档 / 归档率</th>
                <th>待填报</th>
                <th>待审核</th>
                <th>当前退回</th>
                <th>曾退回任务</th>
                <th>累计退回次数</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={"month" in row ? row.month : row.planId}>
                  <td className="bg-card sticky left-0 max-w-[min(14rem,40vw)] min-w-24 text-left font-medium [overflow-wrap:anywhere] whitespace-normal">
                    {"month" in row ? monthLabel(row.month) : row.planName}
                  </td>
                  <td>{number(row.total)}</td>
                  {split && (
                    <>
                      <td>{number(row.issuedCount ?? row.total)}</td>
                      <td>{number(row.withdrawnCount ?? 0)}</td>
                    </>
                  )}
                  <RateCell count={row.executedCount} rate={row.executionRate} color="bg-(--series-primary)" />
                  <RateCell count={row.byStatus.archived} rate={row.archiveRate} color="bg-(--series-secondary)" />
                  <td>{number(row.byStatus.assigned)}</td>
                  <td>{number(row.byStatus.submitted)}</td>
                  <td>{number(row.byStatus.returned)}</td>
                  <td>{number(row.returnedTaskCount)}</td>
                  <td>{number(row.returnCount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function ExecutionReport({ report }: { report: Report }) {
  const grouped = report.byPlan.reduce((sum, row) => sum + row.total, 0);
  return (
    <div className="space-y-4">
      {grouped !== report.summary.total && (
        <p role="alert" className="text-destructive text-sm">
          巡检任务共 {number(report.summary.total)} 项，按方案合计 {number(grouped)}{" "}
          项。请核对服务版本和方案目录后再使用分组数据。
        </p>
      )}
      <Breakdown monthly={false} rows={report.byPlan} />
      <Breakdown monthly rows={report.byMonth} />
    </div>
  );
}
