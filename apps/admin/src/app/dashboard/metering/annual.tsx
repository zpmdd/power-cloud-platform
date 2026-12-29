import { Button } from "@/components/ui/button";

import { Empty } from "../_components/state";
import { CsvButton, PlanActions } from "./controls";
import {
  type Annual,
  amount,
  decimal,
  type Kind,
  metricCells,
  rate,
  type Summary,
  type Target,
  types,
  type Unit,
} from "./metering";
import { PlanDetail } from "./plan-detail";

export function YearReport({
  data,
  unit,
  kind,
  open,
  refresh,
  visit,
}: {
  data: Annual;
  unit: Unit;
  kind: Kind;
  open: (target: Target) => void;
  refresh: () => void;
  visit: (month: string) => void;
}) {
  const hasPlan = kind === "generation" || kind === "export";
  const first = data.months[0].month;
  const last = data.months[data.months.length - 1].month;
  const selected = data.total.metrics[kind];
  const hasData = selected.dayCount > 0 || selected.planKwh !== null;
  const comparable = data.months.filter((row) => row.metrics[kind].completionRate !== null).length;
  const peak = Math.max(
    1,
    ...data.months.flatMap((row) => {
      const metric = row.metrics[kind];
      return [metric.planKwh ?? 0, metric.actualKwh ?? 0];
    }),
  );
  const additional = (["import", "auxiliary"] as const).filter((key) => key !== kind);
  const rows = [...data.months, { ...data.total, month: "区间合计", exportPlanVersion: null }];
  const title = types[kind];
  const amountLabel = (name: string) => `${name}（${unit}）`;

  function cells(row: Summary) {
    const metric = row.metrics[kind];
    return (
      <>
        {hasPlan && <td className="text-right">{amount(metric.planKwh, unit)}</td>}
        <td className="text-right font-medium">{amount(metric.actualKwh, unit)}</td>
        <td className="text-right">
          {metric.dayCount} / {row.calendarDays}
        </td>
        {hasPlan && (
          <>
            <td className="text-right">{amount(metric.deviationKwh, unit)}</td>
            <td className="text-right">{rate(metric.completionRate)}</td>
          </>
        )}
        {additional.map((key) => (
          <td key={key} className="text-muted-foreground text-right">
            {amount(row.metrics[key].actualKwh, unit)}
          </td>
        ))}
      </>
    );
  }
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 @xl:px-5">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="panel-title">
            {data.year} 年{title}对比
          </h2>
          <span className="text-muted-foreground text-xs">
            {first} 至 {last} · {unit}
          </span>
        </div>
        <CsvButton
          name={`${first}-${last}-${title}`}
          headers={[
            "月份",
            "口径",
            ...(hasPlan
              ? [amountLabel("计划"), amountLabel("实绩"), "已报天数", amountLabel("偏差"), "完成率"]
              : [amountLabel("实绩"), "已报天数"]),
            ...additional.map((key) => amountLabel(types[key])),
            ...(kind === "export" ? ["上网计划版本"] : []),
          ]}
          rows={rows.map((row) => [
            row.month,
            title,
            ...(hasPlan
              ? metricCells(row.metrics[kind], unit)
              : [decimal(row.metrics[kind].actualKwh, unit), row.metrics[kind].dayCount]),
            ...additional.map((key) => decimal(row.metrics[key].actualKwh, unit)),
            ...(kind === "export" ? [row.exportPlanVersion] : []),
          ])}
        />
      </div>
      {hasPlan && (
        <p className="text-muted-foreground px-4 pb-3 text-xs leading-relaxed @xl:px-5">
          <span className="text-foreground font-medium">
            可比 {comparable} / {data.months.length} 个月。
          </span>
          同月计划大于 0 且有实报才可比，实报 0
          也计入。区间完成率按可比月实绩合计除以对应计划合计计算，无可比月显示“—”。
        </p>
      )}
      {!hasData && <Empty>该区间暂无{title}数据，可按月查看明细。</Empty>}
      <div className="overflow-x-auto">
        <table className="data-table" aria-label={`${data.year} 年${title}逐月对比`}>
          <thead>
            <tr>
              <th>月份与计划</th>
              <th>
                <div className="flex items-center gap-1.5">
                  {hasPlan && (
                    <>
                      <span className="h-1 w-3 rounded-full bg-(--series-muted)" />
                      计划
                    </>
                  )}
                  <span className="h-1 w-3 rounded-full bg-(--series-primary)" />
                  实绩
                </div>
              </th>
              {hasPlan && <th className="text-right">计划</th>}
              <th className="text-right">实绩</th>
              <th className="text-right">已报天数</th>
              {hasPlan && (
                <>
                  <th className="text-right">偏差</th>
                  <th className="text-right">完成率</th>
                </>
              )}
              {additional.map((key) => (
                <th key={key} className="text-right">
                  {types[key]}
                </th>
              ))}
              {kind === "export" && <th className="text-right">上网计划</th>}
            </tr>
          </thead>
          <tbody>
            {data.months.map((row) => {
              const metric = row.metrics[kind];
              return (
                <tr key={row.month}>
                  <td>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="link"
                        size="sm"
                        className="h-auto w-9 justify-start px-0 text-(--series-primary)"
                        aria-label={`查看 ${row.month} 月报`}
                        onClick={() => visit(row.month)}
                      >
                        {Number(row.month.slice(-2))} 月
                      </Button>
                      <PlanDetail row={row} unit={unit} refresh={refresh} />
                    </div>
                  </td>
                  <td className="min-w-[104px]">
                    <div aria-hidden className="space-y-1">
                      {hasPlan && (
                        <div
                          className="h-1.5 rounded-full bg-(--series-muted)"
                          style={{ width: `${((metric.planKwh ?? 0) / peak) * 100}%` }}
                        />
                      )}
                      <div
                        className="h-1.5 rounded-full bg-(--series-primary)"
                        style={{ width: `${((metric.actualKwh ?? 0) / peak) * 100}%` }}
                      />
                    </div>
                  </td>
                  {cells(row)}
                  {kind === "export" && (
                    <td className="text-right">
                      <span className="text-muted-foreground mr-1 text-xs">
                        {row.exportPlanVersion === null ? "未建" : `V${row.exportPlanVersion}`}
                      </span>
                      <PlanActions row={row} open={open} showHistory={false} />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="bg-muted/40 border-t font-semibold">
              <td colSpan={2}>区间合计</td>
              {cells(data.total)}
              {kind === "export" && <td />}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="text-muted-foreground px-4 py-3 text-xs @xl:px-5">
        点击月份查看月报，计划详情可查看同月发电和上网计划的版本与变更原因。
        {hasPlan && "计划和实绩分别合计。任一月只有计划或只有实绩时，区间偏差显示“—”。"}
      </p>
    </section>
  );
}
