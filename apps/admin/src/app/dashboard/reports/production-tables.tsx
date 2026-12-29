import { useState } from "react";

import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import { businessHref, findBusiness } from "../_components/workspace/business";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { pageFor } from "../_components/workspace/navigation";
import { WorkspaceLink } from "../_components/workspace/workspace";
import { EnergyColumn } from "../metering/controls";
import { type CheckedReport, ComparisonDownload, ComparisonReport } from "./comparison-report";
import { EnergyChart, ReportBasis } from "./energy-chart";
import { gridPeriod, initialFilters, useReportFilter } from "./grid-report";
import { OwnerReport, type OwnerScope } from "./owner-report";
import { ProductionBody } from "./production-body";
import {
  analysisRows,
  calendarProgress,
  productionRows,
  type StatisticsSite,
  type StatisticsView,
  statisticsCsv,
} from "./production-statistics";
import { StatisticsConditions } from "./statistics-conditions";

const hoursNote =
  "等效利用小时数试算值 = 上网电量（kWh）÷（并网容量（MW）× 1000）。小计和合计先汇总再计算，结果四舍五入保留两位小数。";

const explanations = {
  "generation-month": `月完成率按当月上网量与计划比较。当年完成率按年初至所选月已报上网量除以全年上网计划计算。缺整月实绩或全年任一月计划缺失时不显示当年完成率。${hoursNote}`,
  "generation-year": `每站按月列示。完成率按同站同月有实绩且计划为正的记录合并计算。合计容量按站计算一次。${hoursNote}`,
  "monthly-analysis":
    "按项目部归集。发电量完成率试用上网量除以计划上网量。限电率试用限电量除以上网量与限电量之和。三项加回分别计算，不互相叠加，不改变实绩。",
};

const chartTitles = {
  "generation-month": "各站发电量",
  "generation-year": "逐月发电量",
  "monthly-analysis": "项目部损失电量",
};

function Results({
  source,
  exportSlot,
  kind,
  month,
  period,
  lagOnly,
}: {
  source: CheckedReport;
  exportSlot: HTMLDivElement | null;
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
  const total = table.lines.find((line) => line.summary && line.key === "total");
  const name = findBusiness(kind)?.title ?? "电量统计";
  const timeNote =
    kind === "generation-month"
      ? `本版按东八区日历天数计算，取今日与所选月末的较早日期。年度时间进度 ${(progress * 100).toFixed(2)}%，落后至少 10 个百分点的站行标红。`
      : "";
  const note = explanations[kind] + timeNote + (lagOnly ? "仅列进度落后的电站。" : "");
  // 只移动显示位置，导出仍随当前结果一起卸载并取消复核。
  const actions = (
    <>
      {table.lines.length > 0 && (
        <ComparisonDownload
          source={source}
          key={JSON.stringify([period, source.report.snapshot, lagOnly])}
          filename={`电力云平台-${name}-${period}${lagOnly ? "-负偏差" : ""}-虚构.csv`}
          csv={() => statisticsCsv(period, table, note)}
        />
      )}
      <ReportBasis>
        <p>{explanations[kind]}</p>
        {timeNote && <p>{timeNote}</p>}
        <p>
          {analysis
            ? "各项损失仅合计日报已填值，实报零计入。缺任一站日的上网量或对应损失时，不试算该项加回比例。"
            : "图中发电量与表中上网量分别汇总已报值。未发电天数只计实报为零的日期。核定、并网容量分列，未维护时留空。"}
        </p>
        <p>导出前核对报表版本。CSV 保留表格明细，缺项留空。</p>
      </ReportBasis>
    </>
  );
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
        <h2 className="panel-title">{period}</h2>
        <span className="text-muted-foreground mr-auto text-(length:--work-note) tabular-nums">
          {total && <>覆盖 {total.cells[2]} · </>}
          {table.coverage}
        </span>
        {exportSlot && table.lines.length > 0 ? createPortal(actions, exportSlot) : actions}
      </div>
      {table.lines.length === 0 ? (
        <Empty>{lagOnly ? "没有达到负偏差条件的可比电站。" : "当前条件下没有可显示的记录。"}</Empty>
      ) : (
        <>
          <EnergyChart
            key={String(lagOnly)}
            title={chartTitles[kind]}
            unit="万 kWh"
            data={table.chart}
            kind={annual ? "line" : "horizontal"}
            series={analysis ? ["限电", "故障损失", "外部或检修损失"] : ["实际发电", "发电计划"]}
          />
          <div className="overflow-x-auto border-t">
            <table className="data-table tabular-nums" data-production={kind}>
              <caption className="sr-only">
                {period} · {name} · 虚构演示
              </caption>
              <thead>
                <tr>
                  {table.headers.map((h, index) => (
                    <th key={h} scope="col" data-name={index < (analysis ? 1 : 3) || undefined}>
                      <EnergyColumn title={h} />
                    </th>
                  ))}
                </tr>
              </thead>
              <ProductionBody table={table} annual={annual} total={total} />
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function GenerationPeriods({ kind }: { kind: StatisticsView }) {
  const menu = useMenuApplication();
  return (
    <nav aria-label="发电量统计周期" className="bg-muted inline-flex gap-1 rounded-md p-1">
      {(["generation-month", "generation-year"] as const).map((key) => {
        const href = businessHref(key);
        if (key !== kind && (!menu || !pageFor(href, menu.available))) return null;
        return (
          <Button key={key} size="sm" variant={key === kind ? "default" : "ghost"} asChild>
            <WorkspaceLink href={href} aria-current={kind === key ? "page" : undefined}>
              {key === "generation-month" ? "月度统计" : "年度统计"}
            </WorkspaceLink>
          </Button>
        );
      })}
    </nav>
  );
}

export function ProductionTables({ kind }: { kind: StatisticsView }) {
  const { month, update } = useStation();
  const [filters, change] = useReportFilter(initialFilters);
  const [revision, setRevision] = useState(0);
  const [lagOnly, setLagOnly] = useState(false);
  const [exportSlot, setExportSlot] = useState<HTMLDivElement | null>(null);
  const reload = () => setRevision((n) => n + 1);
  const annual = kind === "generation-year";
  const period = gridPeriod(month, annual, filters);
  const query =
    kind === "generation-month"
      ? { year: period.year, start: 1, end: 12, statistics: true }
      : { ...period, statistics: true };
  const analysis = kind === "monthly-analysis";
  const conditions = (scope?: OwnerScope) => (
    <StatisticsConditions
      kind={kind}
      scope={scope}
      month={month}
      setMonth={(value) => update({ month: value })}
      filters={filters}
      change={change}
      lagOnly={lagOnly}
      setLagOnly={setLagOnly}
      exportRef={setExportSlot}
      reload={reload}
    />
  );
  return (
    <div className="space-y-4">
      <PageHeading title="电量统计" detail="虚构演示 · 授权电站">
        {!analysis && <GenerationPeriods kind={kind} />}
      </PageHeading>
      <OwnerReport revision={revision} reload={reload} conditions={conditions}>
        {(sites) =>
          period.valid ? (
            <ComparisonReport
              sites={sites}
              period={query}
              reload={reload}
              legacy={<Empty>请使用支持统计明细的服务后重新统计。</Empty>}
            >
              {(source) => (
                <Results
                  kind={kind}
                  month={month}
                  period={period.label}
                  source={source}
                  lagOnly={lagOnly}
                  exportSlot={exportSlot}
                />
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
