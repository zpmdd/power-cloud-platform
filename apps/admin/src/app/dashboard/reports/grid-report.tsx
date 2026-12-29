import { useState } from "react";

import Link from "next/link";

import { ArrowDownLeft, ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, Gauge, Target } from "lucide-react";

import { Button } from "@/components/ui/button";
import { monthLabel } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { pageFor } from "../_components/workspace/navigation";
import { Choice } from "../metering/controls";
import { type Annual, amount, type Metric, rate, type Summary, type Unit } from "../metering/metering";
import { GridChart, gridPoint, ReportBasis } from "./energy-chart";

export type GridReport = Annual & { stationId: string; snapshot?: string };

export function initialReport(entry?: string) {
  if (entry === "grid-statistics") return "grid-month";
  if (entry === "owner-comparison") return "owners";
  return "generation";
}

export const statuses = { all: "全部情况", behind: "未完成", reached: "已完成", unknown: "不可比" };
const months = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [index + 1, `${index + 1} 月`]));
const units = { "万 kWh": "万 kWh", kWh: "kWh" } as const;

export type Filters = { start: number; end: number; status: keyof typeof statuses; unit: Unit };
export const initialFilters: Filters = { start: 1, end: 12, status: "all", unit: "万 kWh" };

// 只在用户改选时撤销待处理的搜索，初次挂载和数据回包不撤销。
export function useReportFilter<T>(initial: T) {
  const menu = useMenuApplication();
  const [value, setValue] = useState(initial);
  function change(next: T) {
    menu?.prepareSearch();
    setValue(next);
  }
  return [value, change] as const;
}

export function gridPeriod(month: string, annual: boolean, filters: Filters) {
  const year = month.slice(0, 4);
  const start = annual ? filters.start : Number(month.slice(5));
  const end = annual ? filters.end : start;
  const range = start === end ? String(start) : `${start}–${end}`;
  return {
    year,
    start,
    end,
    status: filters.status,
    label: annual ? `${year} 年 ${range} 月` : monthLabel(month),
    valid: start <= end,
    query: `year=${year}&startMonth=${start}&endMonth=${end}&status=${filters.status}`,
    filename: `上网与下网-${year}年${range}月-${statuses[filters.status]}-虚构.csv`,
  };
}

export function hasGridData({ metrics }: Summary) {
  return metrics.export.planKwh !== null || metrics.export.actualKwh !== null || metrics.import.actualKwh !== null;
}

// 完成率显示值可能已舍入为 100.00%，完成情况按原始电量判断。
export function progress({ planKwh, actualKwh }: Pick<Metric, "planKwh" | "actualKwh">) {
  if (planKwh === null || planKwh <= 0 || actualKwh === null) return "unknown";
  return actualKwh < planKwh ? "behind" : "reached";
}

export function deviation(metric: Pick<Metric, "deviationKwh">, unit: Unit) {
  const value = metric.deviationKwh;
  return (value !== null && value > 0 ? "+" : "") + amount(value, unit);
}

export function GridYear() {
  const { month, update } = useStation();
  const year = Number(month.slice(0, 4));
  const change = (next: number) => update({ month: `${next}${month.slice(4)}` });
  return (
    <div className="flex items-center gap-2 rounded-lg border px-1">
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="上一年"
        disabled={year <= 1000}
        onClick={() => change(year - 1)}
      >
        <ChevronLeft />
      </Button>
      <span className="text-sm font-medium tabular-nums">{year} 年</span>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="下一年"
        disabled={year >= 9999}
        onClick={() => change(year + 1)}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}

export function GridFilters({
  annual,
  value,
  change,
}: {
  annual: boolean;
  value: Filters;
  change: (next: Filters) => void;
}) {
  return (
    <div data-energy-fields="grid">
      {annual && (
        <div data-energy-field="">
          <span>月份范围</span>
          <div data-energy-range="">
            <Choice
              label="起始月"
              value={String(value.start)}
              options={months}
              change={(start) => change({ ...value, start: Number(start) })}
            />
            <span className="text-muted-foreground text-xs">至</span>
            <Choice
              label="结束月"
              value={String(value.end)}
              options={months}
              change={(end) => change({ ...value, end: Number(end) })}
            />
          </div>
        </div>
      )}
      <div data-energy-field="">
        <span>完成情况</span>
        <Choice
          label="上网计划完成情况"
          value={value.status}
          options={statuses}
          change={(status) => change({ ...value, status: status as Filters["status"] })}
        />
      </div>
      <div data-energy-field="">
        <span>电量单位</span>
        <Choice
          label="电量单位"
          value={value.unit}
          options={units}
          change={(unit) => change({ ...value, unit: unit as Unit })}
        />
      </div>
    </div>
  );
}

function reportedDays(metric: { dayCount?: number | null }, calendarDays: number) {
  return `${metric.dayCount ?? "—"} / ${calendarDays} 天`;
}

function GridSummary({
  report,
  label,
  unit,
  annual,
}: {
  report: GridReport;
  label: string;
  unit: Unit;
  annual: boolean;
}) {
  const menu = useMenuApplication();
  const menuReady = menu && (!menu.key || menu.status) && !menu.status?.checking;
  const metering = menuReady && pageFor("/dashboard/metering", menu.available);
  const { total, months: rows } = report;
  const { export: supplied, import: received } = total.metrics;
  const comparable = rows.filter((row) => progress(row.metrics.export) !== "unknown").length;
  const reported = (metric: Metric) => `已报 ${reportedDays(metric, total.calendarDays)}`;
  const items = [
    {
      name: "计划上网电量",
      icon: Target,
      value: amount(supplied.planKwh, unit),
      note: `上网偏差 ${deviation(supplied, unit)}`,
    },
    { name: "上网电量", icon: ArrowUpRight, value: amount(supplied.actualKwh, unit), note: reported(supplied) },
    { name: "下网电量", icon: ArrowDownLeft, value: amount(received.actualKwh, unit), note: reported(received) },
    {
      name: "上网完成率",
      icon: Gauge,
      value: rate(supplied.completionRate),
      note: annual ? `可比 ${comparable} / ${rows.length} 个月` : statuses[progress(supplied)],
    },
  ];
  return (
    <section className="panel" aria-label="上网与下网汇总">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 @xl:px-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="panel-title">
            {label} · {annual ? `筛选合计（${rows.length} 个月）` : "本站小计"}
          </h2>
          <span className="text-muted-foreground text-(length:--work-note)">{unit}</span>
          <ReportBasis>
            <p>上网完成情况按原值比较。无计划、零计划或缺报时不可比，实报零计入。</p>
            {annual && <p>合计完成率只取筛选后可比月份的上网电量合计除以对应计划合计。</p>}
            <p>电量只汇总已报值。CSV 按 kWh 导出，上下网实绩保留至 0.1 kWh。</p>
          </ReportBasis>
        </div>
        {!annual && metering && (
          <Button asChild size="sm" variant="ghost" className="text-(--series-primary)">
            <Link href={metering.url}>
              查看计量明细
              <ArrowRight />
            </Link>
          </Button>
        )}
      </div>
      <dl data-energy-metrics="" className="grid grid-cols-2 @4xl:grid-cols-4">
        {items.map(({ name, icon: Icon, value, note }) => (
          <div
            key={name}
            className="min-w-0 space-y-2 p-4 not-last:border-r @max-4xl:nth-[-n+2]:border-b @max-4xl:nth-[2]:border-r-0 @xl:px-5"
          >
            <dt className="text-muted-foreground flex items-center gap-2 text-[0.8125rem]">
              <Icon aria-hidden className="size-4 shrink-0" />
              {name}
            </dt>
            <dd className="text-[clamp(1.125rem,2.1cqi,1.75rem)] leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] tabular-nums">
              {value}
            </dd>
            <dd className="text-xs [overflow-wrap:anywhere] text-(--axis-ink) tabular-nums">{note}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function GridCells({ row, unit }: { row: Summary; unit: Unit }) {
  const { export: supplied, import: received } = row.metrics;
  return (
    <>
      <td>{amount(supplied.planKwh, unit)}</td>
      <td className="font-medium text-(--series-primary)">{amount(supplied.actualKwh, unit)}</td>
      <td>{amount(received.actualKwh, unit)}</td>
      <td>{deviation(supplied, unit)}</td>
      <td>{rate(supplied.completionRate)}</td>
      <td className="leading-5">
        <div className="flex justify-between gap-2">
          <span>上网</span> {reportedDays(supplied, row.calendarDays)}
        </div>
        <div className="flex justify-between gap-2">
          <span>下网</span> {reportedDays(received, row.calendarDays)}
        </div>
      </td>
    </>
  );
}

function GridTable({ report, unit, visit }: { report: GridReport; unit: Unit; visit: (month: string) => void }) {
  return (
    <section className="panel overflow-hidden" aria-label="各月小计">
      {hasGridData(report.total) && (
        <GridChart
          unit={unit}
          data={report.months.map(({ month, metrics }) => gridPoint(month, metrics.export, metrics.import))}
        />
      )}
      <div className="overflow-x-auto border-t">
        <table
          data-ledger="grid"
          className="data-table @max-4xl:[&_:is(td,th)]:px-2.5 [&_:is(td,th):not(:first-child)]:text-right"
        >
          <caption className="sr-only">
            {report.year} 年上网和下网电量对比，单位 {unit}
          </caption>
          <thead>
            <tr>
              {[
                "月份",
                "计划上网电量",
                "上网电量",
                "下网电量",
                "上网偏差",
                "上网完成率",
                "已报 / 自然天数",
                "完成情况",
              ].map((heading) => (
                <th key={heading} scope="col" className="first:bg-muted first:sticky first:left-0">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.months.map((row) => (
              <tr key={row.month}>
                <td className="bg-card sticky left-0">
                  <Button
                    size="xs"
                    variant="ghost"
                    className="-ml-2 text-(--series-primary)"
                    aria-label={`查看 ${row.month} 上网月报`}
                    onClick={() => visit(row.month)}
                  >
                    {Number(row.month.slice(5))} 月
                  </Button>
                </td>
                <GridCells row={row} unit={unit} />
                <td>{statuses[progress(row.metrics.export)]}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-muted/35 border-t font-semibold">
              <td className="bg-muted sticky left-0">合计</td>
              <GridCells row={report.total} unit={unit} />
              <td>—</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

export function GridResults({
  report,
  label,
  filters,
  annual,
  reset,
  visit,
}: {
  report: GridReport;
  label: string;
  filters: Filters;
  annual: boolean;
  reset: () => void;
  visit: (month: string) => void;
}) {
  const matched = report.months.length;
  return (
    <div className="space-y-4">
      {matched > 0 && hasGridData(report.total) ? (
        <GridSummary report={report} label={label} unit={filters.unit} annual={annual} />
      ) : (
        <div className="panel">
          <Empty>
            {label} ·{" "}
            {matched
              ? `符合条件的 ${matched} 个月均无上网计划、上网电量和下网电量。`
              : `没有符合“${statuses[filters.status]}”条件的月份。`}
            {filters.status !== "all" && (
              <Button size="sm" variant="outline" onClick={reset}>
                查看全部情况
              </Button>
            )}
          </Empty>
        </div>
      )}
      {annual && matched > 0 && <GridTable report={report} unit={filters.unit} visit={visit} />}
    </div>
  );
}
