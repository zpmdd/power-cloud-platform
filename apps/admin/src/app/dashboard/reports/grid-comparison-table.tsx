import { Button } from "@/components/ui/button";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { amount, rate, type Unit } from "../metering/metering";
import { type CheckedReport, ComparisonDownload, ComparisonReport } from "./comparison-report";
import {
  type GridComparisonRow,
  gridComparisonCsv,
  gridComparisonRows,
  gridStatus,
  readGridRange,
  type StationMonth,
  stationMonth,
} from "./grid-comparison";
import { deviation, type Filters, gridPeriod, statuses } from "./grid-report";
import type { OwnerSite } from "./owner-data";
import { OwnerReport, useStationBatch } from "./owner-report";

type Controls = { filters: Filters; reload: () => void; reset: () => void };

function ReadingCell({
  metric,
  row,
  unit,
}: {
  metric: GridComparisonRow["supplied"];
  row: GridComparisonRow;
  unit: Unit;
}) {
  return (
    <td>
      {amount(metric.actualKwh, unit)}
      <div className="text-muted-foreground text-xs font-normal">
        已报 {metric.dayCount ?? "—"} / {row.days} {row.site ? "天" : "站日"}
      </div>
    </td>
  );
}

function ComparisonRow({ row, unit }: { row: GridComparisonRow; unit: Unit }) {
  const { month, site, supplied, received } = row;
  const title = month ? "月小计" : "筛选合计";
  return (
    <tr className={site ? undefined : "bg-muted/40 border-t font-semibold"}>
      <td className="bg-card w-20 min-w-20 @2xl:sticky @2xl:left-0">
        {month ? `${Number(month.slice(5))} 月` : "合计"}
      </td>
      <td className="bg-card max-w-48 min-w-[148px] wrap-anywhere whitespace-normal @2xl:sticky @2xl:left-20">
        {site ? (
          <>
            <div className="font-medium">{site.name}</div>
            <div className="text-muted-foreground text-xs">{site.owner}</div>
          </>
        ) : (
          <span>
            {title} · {row.stations} 站
          </span>
        )}
      </td>
      <td>{amount(supplied.planKwh, unit)}</td>
      <ReadingCell metric={supplied} row={row} unit={unit} />
      <ReadingCell metric={received} row={row} unit={unit} />
      <td>{deviation(supplied, unit)}</td>
      <td className="font-semibold text-(--series-primary)">{rate(supplied.completionRate)}</td>
      <td>{site ? gridStatus(row) : `可比 ${supplied.comparable} / ${row.count} 站月`}</td>
    </tr>
  );
}

function LegacyRange({
  sites,
  query,
  reload,
  ...props
}: Controls & { sites: OwnerSite[]; query: string; label: string }) {
  const { rows, error } = useStationBatch(sites, readGridRange, query);
  if (!rows) return <Pending error={error} reload={reload} />;
  return <ComparisonTable {...props} stations={rows} />;
}

function ComparisonTable({
  stations,
  source,
  label,
  filters,
  reset,
}: Omit<Controls, "reload"> & {
  stations: StationMonth[][];
  source?: CheckedReport;
  label: string;
}) {
  const { status, unit } = filters;
  const { rows, total } = gridComparisonRows(stations, status);
  if (!rows.length) {
    return (
      <div className="panel">
        <Empty>
          {label} · 所选电站没有符合“{statuses[status]}”的站月。
          <Button size="sm" variant="outline" onClick={reset}>
            查看全部情况
          </Button>
        </Empty>
      </div>
    );
  }

  const { supplied, received } = total;
  const empty = supplied.planKwh === null && supplied.actualKwh === null && received.actualKwh === null;
  return (
    <section className="panel min-w-0 overflow-hidden" aria-label="多站逐月上网对照">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 @xl:px-5">
        <div className="space-y-1">
          <h2 className="panel-title">{label} · 多站对照</h2>
          <p className="text-muted-foreground text-xs leading-5 tabular-nums">
            匹配 {total.stations} / {stations.length} 站 · 可比 {supplied.comparable} / {total.count} 站月 · 上网合计{" "}
            {amount(supplied.actualKwh, unit)} {supplied.actualKwh !== null && unit} · 完成率{" "}
            {rate(supplied.completionRate)}
          </p>
        </div>
        <ComparisonDownload
          key={JSON.stringify([status, unit])}
          source={source}
          filename={`电力云平台-上网多站对照-${label}-${statuses[status]}-虚构.csv`}
          csv={() => gridComparisonCsv(label, status, rows)}
        />
      </div>
      {empty && (
        <p role="status" className="bg-muted/40 text-muted-foreground px-4 py-3 text-sm">
          匹配的站月均无上网计划和上下网读数，仅列出月份和报送情况。
        </p>
      )}
      <div className="max-h-[65dvh] overflow-auto">
        <table
          data-ledger="grid"
          className="data-table @max-4xl:[&_:is(td,th)]:px-2.5 [&_:is(td,th):nth-child(n+3)]:text-right"
        >
          <caption className="sr-only">
            {label} · 按电站逐月对照，电量单位 {unit}
          </caption>
          <thead className="bg-muted sticky top-0 z-10">
            <tr>
              <th scope="col" className="bg-muted w-20 min-w-20 @2xl:sticky @2xl:left-0">
                月份
              </th>
              <th scope="col" className="bg-muted @2xl:sticky @2xl:left-20">
                电站 / 业主
              </th>
              <th scope="col">上网计划</th>
              <th scope="col">上网电量</th>
              <th scope="col">下网电量</th>
              <th scope="col">上网偏差</th>
              <th scope="col">上网完成率</th>
              <th scope="col">完成情况</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <ComparisonRow key={JSON.stringify([row.month, row.site?.id])} row={row} unit={unit} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-muted-foreground space-y-1 border-t px-4 py-3 text-xs leading-5">
        <p>
          一座电站的一个月计为一个站月。完成率仅汇总同站同月上网计划大于 0
          且有实报的记录，用上网实报合计除以对应计划合计。实报 0
          计入，缺计划、零计划或缺报均不可比。任一站月只有计划或只有实报时，汇总偏差留空。
        </p>
        <p>
          虚构样例 · 电量单位 {unit}，CSV 以 kWh 导出当前筛选结果，上下网实绩保留到 0.1
          kWh。上网、下网分别统计已报天数，应报按自然月计算，小计和合计按站日累加。
        </p>
        {(supplied.dayCount === null || received.dayCount === null) && (
          <p>部分报表未提供已报天数，相关明细和合计的已报天数显示“—”，CSV 留空。</p>
        )}
      </div>
    </section>
  );
}

export function GridComparison({ filters, revision, reload, reset }: Controls & { revision: number }) {
  const { month } = useStation();
  const period = gridPeriod(month, true, { ...filters, status: "all" });
  const table = { label: period.label, filters, reset };
  return (
    <OwnerReport revision={revision} reload={reload}>
      {(sites) =>
        period.valid && (
          <ComparisonReport
            key={period.query}
            sites={sites}
            period={period}
            reload={reload}
            legacy={<LegacyRange {...table} sites={sites} query={period.query} reload={reload} />}
          >
            {(source) => (
              <ComparisonTable
                {...table}
                stations={source.report.stations.map(({ grid }, i) =>
                  grid.months.map((row) => stationMonth(sites[i], row)),
                )}
                source={source}
              />
            )}
          </ComparisonReport>
        )
      }
    </OwnerReport>
  );
}
