import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { number } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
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

function SummaryRow({ row, drill, totalLabel = "全年合计" }: { row: Row; drill: Drill; totalLabel?: string }) {
  const label = row.month ? `${Number(row.month.slice(5))} 月` : (row.unit ?? totalLabel);
  const cells: { name: string; count: number; amount?: number; filter: Filters }[] = [
    { name: "奖励", count: row.rewardCount, amount: row.rewardFen, filter: { kind: "reward" } },
    { name: "惩罚", count: row.penaltyCount, amount: row.penaltyFen, filter: { kind: "penalty" } },
    { name: "待处理", count: row.pendingCount, filter: { status: "pending" } },
    { name: "已确认", count: row.confirmedCount, filter: { status: "confirmed" } },
    { name: "合计", count: row.count, filter: {} },
  ];
  return (
    <tr>
      <td className="bg-card sticky left-0 font-medium">{label}</td>
      {!row.count ? (
        <td colSpan={5} className="text-muted-foreground text-center text-xs">
          暂无记录
        </td>
      ) : (
        cells.map(({ name, count, amount, filter }) => (
          <td key={name} className="text-right">
            {count ? (
              <button
                type="button"
                className="rounded-sm text-(--series-primary) underline-offset-4 hover:underline"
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
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3.5 @xl:px-5">
        <h2 className="panel-title">
          {periodLabel} · {title}
        </h2>
        <span className="text-muted-foreground text-xs">点击笔数查看明细 · 金额单位为元</span>
      </div>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="data-table" aria-label={title}>
            <thead>
              <tr>
                <th className="bg-card sticky left-0">{byMonth ? "考核月份" : "考核单位"}</th>
                <th className="text-right">奖励笔数 / 金额</th>
                <th className="text-right">惩罚笔数 / 金额</th>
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
