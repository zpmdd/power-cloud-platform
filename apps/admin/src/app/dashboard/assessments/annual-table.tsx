import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { number } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import { StatisticsChart } from "../_components/statistics-chart";
import { type AnnualReport, type Filters, type Summary, yuan } from "./assessments";

export function YearPicker() {
  const { month, update } = useStation();
  const year = Number(month.slice(0, 4));
  return (
    <div className="flex items-center gap-2 text-sm font-medium tabular-nums">
      <Button
        variant="outline"
        size="icon"
        aria-label="上一年"
        disabled={year === 1000}
        onClick={() => update({ month: String(year - 1) + month.slice(4) })}
      >
        <ChevronLeft />
      </Button>
      {year} 年
      <Button
        variant="outline"
        size="icon"
        aria-label="下一年"
        disabled={year === 9999}
        onClick={() => update({ month: String(year + 1) + month.slice(4) })}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}

type Drill = (filters: Filters, month?: string) => void;
type Row = Summary & { month?: string; unit?: string };

function rowLabel(row: Row, fallback = "全年合计") {
  return row.month ? `${Number(row.month.slice(5))} 月` : (row.unit ?? fallback);
}

function SummaryRow({ row, drill, totalLabel = "全年合计" }: { row: Row; drill: Drill; totalLabel?: string }) {
  const label = rowLabel(row, totalLabel);
  const cells: { name: string; count: number; amount?: number; filter: Filters }[] = [
    { name: "奖励", count: row.rewardCount, amount: row.rewardFen, filter: { kind: "reward" } },
    { name: "惩罚", count: row.penaltyCount, amount: row.penaltyFen, filter: { kind: "penalty" } },
    { name: "待处理", count: row.pendingCount, filter: { status: "pending" } },
    { name: "已确认", count: row.confirmedCount, filter: { status: "confirmed" } },
    { name: "合计", count: row.count, filter: {} },
  ];
  return (
    <tr>
      <td className="bg-card max-w-[14em] font-medium wrap-anywhere whitespace-normal @2xl:sticky @2xl:left-0">
        {label}
      </td>
      {!row.count ? (
        <td colSpan={5} className="text-muted-foreground text-center">
          暂无记录
        </td>
      ) : (
        cells.map(({ name, count, amount, filter }) => (
          <td key={name} className="text-right">
            {count ? (
              <button
                type="button"
                className="focus-visible:outline-ring rounded-sm text-(--series-primary) underline decoration-current/40 underline-offset-4 hover:decoration-current focus-visible:outline-2"
                aria-label={`查看${label} · ${name} ${count} 笔明细${amount !== undefined ? `，${yuan(amount)} 元` : ""}`}
                onClick={() => drill({ unit: row.unit, ...filter }, row.month)}
              >
                {number(count)} 笔{amount !== undefined && <span className="text-foreground ml-2">{yuan(amount)}</span>}
              </button>
            ) : (
              <span className="text-muted-foreground">
                0 笔{amount !== undefined && <span className="ml-2">0.00</span>}
              </span>
            )}
          </td>
        ))
      )}
    </tr>
  );
}

export function AnnualTable({
  report,
  periodLabel,
  group,
  drill,
}: {
  report: AnnualReport;
  periodLabel: string;
  group: "month" | "unit";
  drill: Drill;
}) {
  const byMonth = group === "month";
  const rows: Row[] = byMonth ? report.months : report.units;
  const title = byMonth ? "各月奖惩" : "按考核单位汇总";
  return (
    <section className="panel min-w-0 overflow-hidden [&>figure]:rounded-none [&>figure]:border-0">
      {report.total.count > 0 && rows.length ? (
        <StatisticsChart
          title={`${periodLabel} · ${title}`}
          unit="笔"
          kind={byMonth ? "bar" : "horizontal"}
          series={["奖励", "惩罚"]}
          data={rows.map((row) => ({
            label: rowLabel(row),
            values: row.count ? [row.rewardCount, row.penaltyCount] : [null, null],
          }))}
        />
      ) : (
        <h2 className="panel-title px-4 py-3.5 @xl:px-5">
          {periodLabel} · {title}
        </h2>
      )}
      {rows.length ? (
        <div className="overflow-x-auto border-t">
          <table className="data-table" data-ledger="summary" aria-label={title}>
            <thead>
              <tr>
                <th className="bg-card @2xl:sticky @2xl:left-0">{byMonth ? "考核月份" : "考核单位"}</th>
                <th className="text-right">奖励笔数 / 金额（元）</th>
                <th className="text-right">惩罚笔数 / 金额（元）</th>
                <th className="text-right">待处理</th>
                <th className="text-right">已确认</th>
                <th className="text-right">合计</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <SummaryRow key={row.month ?? row.unit} row={row} drill={drill} />
              ))}
            </tbody>
            <tfoot className="bg-muted/40 border-t font-semibold">
              <SummaryRow
                row={report.total}
                drill={drill}
                totalLabel={report.periodType === "range" ? "区间合计" : "全年合计"}
              />
            </tfoot>
          </table>
        </div>
      ) : (
        <Empty>该站所选时段暂无考核记录。</Empty>
      )}
    </section>
  );
}
