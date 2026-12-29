import { monthLabel, number, statusNames } from "@/lib/power";

import { Empty } from "../_components/state";
import { StatisticsChart } from "../_components/statistics-chart";
import { type Report, type Summary, statuses } from "./inspection";

function percent(rate: number | null) {
  return rate === null ? "—" : `${rate.toFixed(2)}%`;
}

export function Overview({ summary, showDistribution }: { summary: Summary; showDistribution: boolean }) {
  const { total, byStatus, executedCount, executionRate, archiveRate, returnedTaskCount, returnCount } = summary;
  const metrics = [
    {
      label: "有效任务",
      count: total,
      detail:
        summary.issuedCount === undefined || summary.withdrawnCount === undefined
          ? "累计与撤派未分列"
          : `累计派发 ${number(summary.issuedCount)} · 已核撤派 ${number(summary.withdrawnCount)}`,
    },
    { label: "已执行", count: executedCount, detail: `执行率 ${percent(executionRate)}` },
    { label: "已归档", count: byStatus.archived, detail: `归档率 ${percent(archiveRate)}` },
    { label: "累计退回", unit: "次", count: returnCount, detail: `曾退回 ${number(returnedTaskCount)} 单` },
  ];
  const distribution = statuses.map((status) => ({ label: statusNames[status], values: [byStatus[status]] }));
  return (
    <>
      <section className="panel tabular-nums" aria-label="巡检任务统计">
        <dl className="grid grid-cols-2 @min-[770px]:grid-cols-[1.4fr_repeat(3,1fr)]">
          {metrics.map(({ label, count, detail, unit = "单" }) => (
            <div
              key={label}
              className="min-w-0 border-r px-3 py-2 wrap-anywhere last:border-r-0 @max-[770px]:nth-[-n+2]:border-b @max-[770px]:nth-[2]:border-r-0"
            >
              <dt className="inline font-medium text-(length:--work-body)">{label}</dt>
              <dd className="inline">
                <strong className="ml-2 text-[1.1rem] font-semibold">{number(count)}</strong>
                <span className="ml-1 text-(length:--work-label)">{unit}</span>
                <span className="text-muted-foreground block text-(length:--work-note)">{detail}</span>
              </dd>
            </div>
          ))}
        </dl>
        {!showDistribution && total > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t px-3 py-2 text-(length:--work-label)">
            {statuses
              .filter((status) => status !== "archived")
              .map((status) => (
                <span key={status}>
                  {statusNames[status]} {number(byStatus[status])} 单
                </span>
              ))}
          </div>
        )}
      </section>
      {showDistribution && total > 0 && (
        <StatisticsChart
          title="巡检任务当前状态"
          kind="horizontal"
          unit="单"
          series={["有效任务"]}
          data={distribution}
        />
      )}
    </>
  );
}

export function RateCell({
  count,
  rate,
  color,
  unit = "项",
}: {
  count: number;
  rate: number | null;
  color: string;
  unit?: "项" | "单";
}) {
  return (
    <td>
      <div className="ml-auto w-fit min-w-[8em] space-y-1 tabular-nums">
        <div className="flex justify-between gap-2">
          <span>
            {number(count)} {unit}
          </span>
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
    <section className="panel min-w-0">
      <h2 className="panel-title px-4 py-2.5">{title}</h2>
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
                  <RateCell
                    unit="单"
                    count={row.executedCount}
                    rate={row.executionRate}
                    color="bg-(--series-primary)"
                  />
                  <RateCell
                    unit="单"
                    count={row.byStatus.archived}
                    rate={row.archiveRate}
                    color="bg-(--series-secondary)"
                  />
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

// 只画服务已列出的派单月份。单月改看方案，不把缺月补成零。
function ReportChart({ report }: { report: Report }) {
  if (!report.summary.total) return <p role="status">本次查询没有有效巡检任务。</p>;
  if (report.byMonth.length > 1) {
    return (
      <StatisticsChart
        title="按派单月比较执行情况"
        kind="bar"
        unit="单"
        series={["有效任务", "已执行", "已归档"]}
        data={report.byMonth.map((row) => ({
          label: row.month,
          values: [row.total, row.executedCount, row.byStatus.archived],
        }))}
      />
    );
  }
  return (
    <StatisticsChart
      title="各方案归档情况"
      kind="horizontal"
      unit="单"
      series={["有效任务", "已归档"]}
      data={[...report.byPlan]
        .sort((a, b) => b.total - a.total)
        .map((row) => ({
          label: row.planName,
          values: [row.total, row.byStatus.archived],
        }))}
    />
  );
}

export function ExecutionReport({ report }: { report: Report }) {
  const names = new Set(report.byPlan.map((row) => row.planName));
  const byPlan =
    names.size === report.byPlan.length
      ? report.byPlan
      : report.byPlan.map((row) => ({ ...row, planName: `${row.planName} · ${row.planId}` }));
  const grouped = report.byPlan.reduce((sum, row) => sum + row.total, 0);
  return (
    <div className="min-w-0 space-y-3">
      {grouped !== report.summary.total && (
        <p role="alert" className="text-destructive text-sm">
          巡检任务共 {number(report.summary.total)} 项，按方案合计 {number(grouped)}{" "}
          项。请核对服务版本和方案目录后再使用分组数据。
        </p>
      )}
      {grouped === report.summary.total && <ReportChart report={{ ...report, byPlan }} />}
      <Breakdown monthly={false} rows={byPlan} />
      <Breakdown monthly rows={report.byMonth} />
    </div>
  );
}
