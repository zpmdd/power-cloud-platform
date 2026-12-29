import { useState } from "react";

import { cn } from "cn";
import { ArrowDown, ArrowUp } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { EnergyChart, ReportBasis } from "./energy-chart";
import {
  type AnnualReport,
  aggregate,
  deviationGroup,
  figures,
  generationValues,
  monthStatus,
  type Summary,
} from "./report";

function ValueCells({ row, scale }: { row: Summary; scale: number }) {
  const values = figures(row);
  if (!row.hasPlan && !row.hasData) {
    return (
      <td colSpan={6} className="text-muted-foreground text-center text-xs">
        暂无计划和日报
      </td>
    );
  }
  return (
    <>
      <td className="text-right">{row.dayCount}</td>
      <td className="text-right">{values.plan}</td>
      <td className="text-right font-medium text-(--series-primary)">{values.actual}</td>
      <td className="text-right">{values.deviation}</td>
      <td>
        <div className="flex items-center justify-end gap-3">
          {row.completionRate !== null && (
            <span aria-hidden className="bg-muted relative hidden h-1.5 w-24 rounded-sm @4xl:block">
              <span
                className="block h-full rounded-sm bg-(--series-primary)"
                style={{ width: `${(row.completionRate / scale) * 100}%` }}
              />
              <span
                className="border-foreground absolute -top-0.5 h-2.5 border-l"
                style={{ left: `${(100 / scale) * 100}%` }}
              />
            </span>
          )}
          <span className="min-w-16 text-right">{values.rate}</span>
        </div>
      </td>
      <td className="text-right text-xs text-(--axis-ink)">{monthStatus(row)}</td>
    </>
  );
}

function ReportRows({
  report,
  cumulative,
  filter,
  reset,
}: {
  report: AnnualReport;
  cumulative: boolean;
  filter: string;
  reset: () => void;
}) {
  const { month, update } = useStation();
  const [ascending, setAscending] = useState(false);
  const SortIcon = ascending ? ArrowUp : ArrowDown;
  const rows = report.months.map((item) => ({ period: item.month, row: cumulative ? item.cumulative : item }));
  const visible = rows.filter(({ row }) => filter === "全部偏差" || deviationGroup(row) === filter);
  const chart = visible.map(({ period, row }) => {
    const { actualKwh, planKwh } = generationValues(row);
    return { label: `${Number(period.slice(5))} 月`, values: [actualKwh, planKwh] };
  });
  if (!ascending) visible.reverse();
  const scale = Math.max(110, report.total.completionRate ?? 0, ...rows.map(({ row }) => row.completionRate ?? 0));

  return (
    <>
      {visible.length > 0 && (
        <EnergyChart
          key={filter}
          title={cumulative ? "累计发电量" : "逐月发电量"}
          unit="kWh"
          kind={filter === "全部偏差" ? "line" : "bar"}
          series={["实际发电", "发电计划"]}
          data={chart}
        />
      )}
      <div className="overflow-x-auto border-t">
        <table className="data-table @max-4xl:[&_:is(td,th)]:px-2.5">
          <caption className="sr-only">
            {report.year} 年{cumulative ? "截至各月累计" : "逐月"}电量，单位 kWh
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                aria-sort={ascending ? "ascending" : "descending"}
                className="bg-muted sticky left-0 z-10"
              >
                <button
                  type="button"
                  className="inline-flex items-center gap-1"
                  aria-label={ascending ? "按月份降序排列" : "按月份升序排列"}
                  onClick={() => setAscending(!ascending)}
                >
                  {cumulative ? "截至" : "月份"}
                  <SortIcon className="size-3.5" />
                </button>
              </th>
              <th scope="col" className="text-right">
                日报（天）
              </th>
              <th scope="col" className="text-right">
                计划电量
              </th>
              <th scope="col" className="text-right">
                实际电量
              </th>
              <th scope="col" className="text-right">
                偏差
              </th>
              <th scope="col" className="text-right">
                完成率
              </th>
              <th scope="col" className="text-right">
                偏差状态
              </th>
            </tr>
          </thead>
          <tbody>
            <tr className="bg-muted/35 font-semibold">
              <td className="bg-muted sticky left-0">全年合计</td>
              <ValueCells row={report.total} scale={scale} />
            </tr>
            {visible.map(({ period, row }) => (
              <tr key={period} className={cn(period === month && "bg-(--series-primary)/8")}>
                <td className="bg-card sticky left-0">
                  <Button
                    variant="ghost"
                    size="xs"
                    className={cn(
                      "-ml-2 text-(--series-primary)",
                      period === month && "bg-(--series-primary)/10 font-semibold",
                    )}
                    aria-label={`查看 ${period} 月报`}
                    aria-pressed={period === month}
                    onClick={() => update({ month: period })}
                  >
                    {Number(period.slice(5))} 月
                  </Button>
                </td>
                <ValueCells row={row} scale={scale} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!visible.length && (
        <Empty>
          没有符合当前偏差条件的月份。
          <Button variant="outline" size="sm" onClick={reset}>
            清除筛选
          </Button>
        </Empty>
      )}
      <div
        className={cn(
          "flex-wrap justify-between gap-x-4 gap-y-1 border-t px-4 py-2 leading-5 text-(--axis-ink) text-(length:--work-note)",
          cumulative || filter !== "全部偏差" ? "flex" : "hidden @4xl:flex",
        )}
      >
        <span>
          {cumulative && "从 1 月累计，空月沿用上月累计。"}
          {filter !== "全部偏差" && `已筛出 ${visible.length} 个月，全年合计不受筛选影响。`}
        </span>
        <span className="hidden items-center gap-1.5 @4xl:inline-flex">
          <span aria-hidden className="border-foreground h-2.5 border-l" />
          标线为 100%
        </span>
      </div>
    </>
  );
}

export function AnnualTable({ report, error, reload }: { report?: AnnualReport; error?: string; reload: () => void }) {
  const { update } = useStation();
  const [mode, setMode] = useState("monthly");
  const [filter, setFilter] = useState("全部偏差");
  if (!report) return <Pending error={error} reload={reload} />;
  const count = report.months.filter((row) => row.hasPlan).length;
  const { comparable } = aggregate(report.months.map(generationValues));
  if (!report.total.hasPlan && !report.total.hasData) {
    return (
      <section className="panel" aria-label="年度电量统计">
        <Empty>
          {report.year} 年暂无计划和日报。
          {report.year !== "2026" && (
            <Button variant="outline" onClick={() => update({ month: "2026-11" })}>
              查看 2026 年 11 月虚构样例
            </Button>
          )}
        </Empty>
      </section>
    );
  }

  return (
    <section className="panel overflow-hidden" aria-label="年度电量统计">
      <Tabs value={mode} onValueChange={setMode} className="gap-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 @xl:px-5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="panel-title">{report.year} 年电量统计</h2>
            <span className="text-muted-foreground text-xs">
              计划覆盖 {count} 个月 · 可比 {comparable} 个月 · 日报 {report.total.dayCount} 天 · kWh
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ReportBasis>
              <p>发电实绩取生产日报。累计和全年完成率按有正计划和实报的月份汇总，实报零计入。</p>
              <p>计划与实报各自合计。偏差为实际减计划，有月份只报一项时不计算区间偏差。</p>
            </ReportBasis>
            <TabsList aria-label="统计方式">
              <TabsTrigger value="monthly">逐月</TabsTrigger>
              <TabsTrigger value="cumulative">累计</TabsTrigger>
            </TabsList>
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger aria-label="按偏差筛选">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end" position="popper">
                {["全部偏差", "超出计划", "持平", "低于计划", "不可比"].map((value) => (
                  <SelectItem key={value} value={value}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {["monthly", "cumulative"].map((period) => (
          <TabsContent key={period} value={period} className="min-w-0">
            <ReportRows
              report={report}
              cumulative={period === "cumulative"}
              filter={filter}
              reset={() => setFilter("全部偏差")}
            />
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
