import { useState } from "react";

import { Info, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import { findBusiness } from "../_components/workspace/business";
import { Choice } from "../metering/controls";
import { type CheckedReport, ComparisonDownload, ComparisonReport } from "./comparison-report";
import { GridYear, gridPeriod, initialFilters, useReportFilter } from "./grid-report";
import { OwnerReport } from "./owner-report";
import {
  analysisRows,
  calendarProgress,
  productionRows,
  type StatisticsSite,
  type StatisticsView,
  statisticsCsv,
} from "./production-statistics";

const monthOptions = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, `${i + 1} 月`]));
const explanations = {
  "generation-month":
    "月完成率按当月上网量与计划比较。当年完成率按年初至所选月已报上网量除以全年上网计划计算。缺整月实绩或全年任一月计划缺失时不显示当年完成率。",
  "generation-year":
    "每站按月列示。完成率按同站同月有实绩且计划为正的记录合并计算。合计容量按站计算一次，等效利用小时数按上网电量除以并网容量试算。",
  "monthly-analysis":
    "按项目部归集。发电量完成率试用上网量除以计划上网量。限电率试用限电量除以上网量与限电量之和。三项加回分别计算，不互相叠加，不改变实绩。",
};

function Explanation({ label, text }: { label: string; text: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon-xs" title={label} aria-label={label}>
          <Info />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        collisionPadding={10}
        className="max-w-[calc(100vw-1.5rem)] p-4 leading-relaxed"
        aria-label={label}
      >
        <h3 className="font-semibold">{label}</h3>
        <p>{text}</p>
      </PopoverContent>
    </Popover>
  );
}

function Results({
  source,
  kind,
  month,
  period,
  lagOnly,
}: {
  source: CheckedReport;
  kind: StatisticsView;
  month: string;
  period: string;
  lagOnly: boolean;
}) {
  const [asOf] = useState(() => new Date());
  const { stations } = source.report;
  if (!stations.every((s): s is StatisticsSite => Boolean(s.statistics)))
    return <Empty>当前报表未提供统计明细。</Empty>;
  const annual = kind === "generation-year";
  const analysis = kind === "monthly-analysis";
  const progress = calendarProgress(month, asOf);
  const table = analysis ? analysisRows(stations, month) : productionRows(stations, month, annual, progress, lagOnly);
  const name = findBusiness(kind)?.title ?? "电量统计";
  const timeNote =
    kind === "generation-month"
      ? `本版按东八区日历天数计算，取今日与所选月末的较早日期。年度时间进度 ${(progress * 100).toFixed(2)}%，落后至少 10 个百分点的站行标红。`
      : "";
  const note = explanations[kind] + timeNote + (lagOnly ? "仅列进度落后的电站。" : "");
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <h2 className="panel-title">
          {period} · {name}
        </h2>
        <span className="text-muted-foreground mr-auto text-xs tabular-nums">{table.coverage}</span>
        {table.lines.length > 0 && (
          <ComparisonDownload
            source={source}
            key={JSON.stringify([period, source.report.snapshot, lagOnly])}
            filename={`电力云平台-${name}-${period}${lagOnly ? "-负偏差" : ""}-虚构.csv`}
            csv={() => statisticsCsv(period, table, note)}
          />
        )}
        <Explanation label="统计与导出说明" text={`${note}导出前会再次核对当前数据版本，缺项留空。`} />
      </div>
      {table.lines.length === 0 ? (
        <Empty>{lagOnly ? "没有达到负偏差条件的可比电站。" : "当前条件下没有可显示的记录。"}</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table tabular-nums [&_:is(th,td)]:text-right">
            <caption className="sr-only">
              {period} · {name} · 虚构演示
            </caption>
            <thead>
              <tr>
                {table.headers.map((h) => (
                  <th key={h} scope="col" className="align-middle whitespace-nowrap">
                    {h}
                    {h === "当年完成率（%）" && <Explanation label="当年完成率与时间进度" text={note} />}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.lines.map((line) => (
                <tr key={line.key} className={line.summary ? "bg-muted/50 font-semibold" : undefined}>
                  {table.headers.map((h, i) => {
                    if (i < 4 && line.span === 0) return null;
                    const alert = line.lag && h === "当年完成率（%）";
                    return (
                      <td
                        key={h}
                        rowSpan={i < 4 ? line.span : undefined}
                        className={alert ? "text-destructive font-semibold" : undefined}
                      >
                        {line.cells[i] ?? "—"}
                        {alert && <span className="ml-1 text-xs">落后</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="text-muted-foreground space-y-1 border-t px-4 py-3 text-xs leading-5">
        <p>{note}</p>
        {analysis ? (
          <p>
            各项损失显示已填合计。缺少任一站日的上网量或对应损失时，不试算该项比例。当前日报未提供外部原因或检修损失，该项及对应完成率留空。
          </p>
        ) : (
          <p>
            电量和天数按已报数合计。未发电天数仅计实报发电量为零的日期，缺报不计。核定、并网容量使用独立虚构样例，未维护时留空。
          </p>
        )}
      </div>
    </section>
  );
}

export function ProductionTables({ kind }: { kind: StatisticsView }) {
  const { month } = useStation();
  const [filters, change] = useReportFilter(initialFilters);
  const [revision, setRevision] = useState(0);
  const [lagOnly, setLagOnly] = useState(false);
  const reload = () => setRevision((n) => n + 1);
  const annual = kind === "generation-year";
  const period = gridPeriod(month, annual, filters);
  const query =
    kind === "generation-month"
      ? { year: period.year, start: 1, end: 12, statistics: true }
      : { ...period, statistics: true };
  return (
    <div className="space-y-4">
      <PageHeading title="电量统计" detail="虚构演示数据 · 统计范围随业主和电站筛选变化">
        {annual ? (
          <>
            <GridYear />
            <Choice
              label="起始月"
              value={String(filters.start)}
              options={monthOptions}
              change={(value) => change({ ...filters, start: Number(value) })}
            />
            <span className="text-muted-foreground text-sm">至</span>
            <Choice
              label="结束月"
              value={String(filters.end)}
              options={monthOptions}
              change={(value) => change({ ...filters, end: Number(value) })}
            />
          </>
        ) : (
          <MonthSelect />
        )}
        <Button type="button" onClick={reload}>
          <Search />
          统计
        </Button>
      </PageHeading>
      {kind === "generation-month" && (
        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={lagOnly}
            onChange={(e) => setLagOnly(e.target.checked)}
            className="accent-primary size-4"
          />
          【当年完成率】与当前时间进度比负偏差在10%以上
        </label>
      )}
      <OwnerReport revision={revision} reload={reload}>
        {(sites) =>
          period.valid ? (
            <ComparisonReport
              sites={sites}
              period={query}
              reload={reload}
              legacy={<Empty>请使用支持统计明细的服务后重新统计。</Empty>}
            >
              {(source) => (
                <Results kind={kind} month={month} period={period.label} source={source} lagOnly={lagOnly} />
              )}
            </ComparisonReport>
          ) : (
            <Empty>起始月应早于或等于结束月。</Empty>
          )
        }
      </OwnerReport>
    </div>
  );
}
