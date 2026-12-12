"use client";

import { useEffect, useEffectEvent, useState } from "react";

import Link from "next/link";

import { ArrowRight, Download, Gauge, Scale, Target, Zap } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { monthLabel } from "@/lib/power";

import { FileButton, MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { AnnualTable } from "./annual-table";
import { GridComparison } from "./grid-comparison-table";
import {
  GridFilters,
  type GridReport,
  GridResults,
  GridYear,
  gridPeriod,
  hasGridData,
  initialFilters,
} from "./grid-report";
import { OwnerReport } from "./owner-report";
import {
  type AnnualReport,
  comparableAnnual,
  daysInMonth,
  figures,
  type MonthlyReport,
  monthlyCsv,
  monthStatus,
  type Summary,
} from "./report";

function MonthSummary({ report, cumulative }: { report: MonthlyReport; cumulative?: Summary }) {
  const current = figures(report);
  const running = cumulative && figures(cumulative);
  const days = daysInMonth(report.month);
  const metrics = [
    { key: "plan", title: "计划电量", icon: Target },
    { key: "actual", title: "实际电量", icon: Zap },
    { key: "deviation", title: "电量偏差", icon: Scale },
    { key: "rate", title: "计划完成率", icon: Gauge },
  ] as const;

  return (
    <section className="panel" aria-label="月度电量统计">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 @xl:px-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="panel-title">{monthLabel(report.month)}电量</h2>
          <span className="text-sm font-medium text-(--axis-ink)">{monthStatus(report)}</span>
          <span className="text-muted-foreground text-xs tabular-nums">
            日报 {report.dayCount} / {days} 天{report.hasData && report.dayCount < days && "，仅计已报电量"}
          </span>
        </div>
        <Button asChild size="sm" variant="ghost" className="text-(--series-primary)">
          <Link href="/dashboard/daily">
            生产日报
            <ArrowRight />
          </Link>
        </Button>
      </div>
      <dl className="grid grid-cols-2 @4xl:grid-cols-4">
        {metrics.map(({ key, title, icon: Icon }) => (
          <div
            key={key}
            className="min-w-0 space-y-2 p-4 not-last:border-r @max-4xl:nth-[-n+2]:border-b @max-4xl:nth-[2]:border-r-0 @xl:px-5"
          >
            <dt className="text-muted-foreground flex items-center gap-2 text-[0.8125rem]">
              <Icon aria-hidden className="size-4 shrink-0" />
              {title}
            </dt>
            <dd className="flex flex-wrap items-baseline gap-x-1.5">
              <span
                className="max-w-full text-[clamp(1.125rem,2.1cqi,1.75rem)] leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] tabular-nums data-[metric=actual]:text-(--series-primary)"
                data-metric={key}
              >
                {current[key]}
              </span>
              {key !== "rate" && current[key] !== "—" && <span className="text-muted-foreground text-xs">kWh</span>}
            </dd>
            {running && (
              <dd className="text-xs [overflow-wrap:anywhere] text-(--axis-ink) tabular-nums">
                截至 {Number(report.month.slice(5))} 月累计 {running[key]}
              </dd>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}

export default function ReportsPage() {
  const { station, role, month, update } = useStation();
  const [view, setView] = useState("generation");
  const [filters, setFilters] = useState(initialFilters);
  const [revision, setRevision] = useState(0);
  const [compare, setCompare] = useState(false);
  const generation = view === "generation";
  const gridYear = view === "grid-year";
  const showGrid = gridYear || view === "grid-month";
  const multiStation = gridYear && compare;
  const owners = view === "owners";
  const year = month.slice(0, 4);
  const monthly = useResource<MonthlyReport>(
    role,
    generation ? stationPath(station.id, `reports?month=${month}`) : null,
  );
  const annual = useResource<AnnualReport>(
    role,
    generation ? stationPath(station.id, `reports/annual?year=${year}`) : null,
  );
  const period = gridPeriod(month, gridYear, filters);
  const grid = useResource<GridReport>(
    role,
    showGrid && !multiStation && period.valid ? stationPath(station.id, `reports/grid?${period.query}`) : null,
  );
  const gridMismatch = grid.data !== undefined && (grid.data.stationId !== station.id || grid.data.year !== year);
  const report = monthly.data;
  const yearReport = annual.data && comparableAnnual(annual.data);
  const row = yearReport?.months.find((item) => item.month === month);
  const sharedStatus = !report && !annual.data && monthly.error === annual.error;

  function refresh() {
    monthly.reload();
    annual.reload();
    grid.reload();
    setRevision((value) => value + 1);
  }

  function switchView(next: string) {
    setView(next);
    setCompare(false);
    refresh();
  }

  const onVisibilityChange = useEffectEvent(() => {
    if (document.visibilityState === "visible") refresh();
  });
  useEffect(() => {
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  // 两次查询之间可能有日报被修订，避免把不同版本的当月值和累计值放在一起。
  const mismatch =
    (report !== undefined && (report.stationId !== station.id || report.month !== month)) ||
    (yearReport !== undefined && (yearReport.stationId !== station.id || yearReport.year !== year || !row)) ||
    (report !== undefined &&
      row !== undefined &&
      (report.actualKwh !== row.actualKwh ||
        report.planKwh !== row.planKwh ||
        report.dayCount !== row.dayCount ||
        report.hasPlan !== row.hasPlan ||
        report.hasData !== row.hasData));

  return (
    <Tabs value={view} onValueChange={switchView} className="min-w-0 gap-4">
      <PageHeading
        title="电量报表"
        detail={
          owners ? (
            "授权电站 · 同月发电量与上网电量对照"
          ) : (
            <>
              {multiStation ? "授权电站" : station.name} · {generation ? "发电量统计（kWh）" : "上网与下网电量统计"}
            </>
          )
        }
        reload={refresh}
      >
        {gridYear ? <GridYear /> : <MonthSelect />}
        {showGrid && !multiStation && (
          <FileButton
            key={`${station.id}-${period.query}`}
            path={stationPath(station.id, `reports/grid/export?${period.query}`)}
            filename={`${station.id}-${period.filename}`}
            disabled={!grid.data || gridMismatch || !grid.data.months.length || !hasGridData(grid.data.total)}
          />
        )}
        {generation &&
          (report && (report.hasPlan || report.hasData) && !mismatch ? (
            <Button asChild>
              <a href={monthlyCsv(report)} download={`电力云平台-${station.id}-${month}-月报-虚构.csv`}>
                <Download />
                导出月报
              </a>
            </Button>
          ) : (
            <Button disabled>
              <Download />
              导出月报
            </Button>
          ))}
      </PageHeading>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList aria-label="电量报表类型" className="max-w-full flex-wrap group-data-horizontal/tabs:h-auto">
          <TabsTrigger value="generation">发电量报表</TabsTrigger>
          <TabsTrigger value="grid-month">上网月报</TabsTrigger>
          <TabsTrigger value="grid-year">上网年报</TabsTrigger>
          <TabsTrigger value="owners">业主对照</TabsTrigger>
        </TabsList>
        {showGrid && <GridFilters annual={gridYear} value={filters} change={setFilters} />}
      </div>
      <TabsContent value="generation" className="min-w-0 space-y-5">
        {mismatch ? (
          <Pending error="月报与年报的当月数据不一致，请重新读取报表。" reload={refresh} />
        ) : (
          <>
            {report && <MonthSummary report={report} cumulative={row?.cumulative} />}
            {!report && !sharedStatus && <Pending {...monthly} />}
            <AnnualTable
              key={year}
              report={yearReport}
              error={annual.error}
              reload={sharedStatus ? refresh : annual.reload}
            />
          </>
        )}
        <p className="text-muted-foreground text-xs leading-5">
          发电量按虚构样例的生产日报汇总，修订后可刷新核对。上网月报和年报使用独立的上网计划与读数。
        </p>
      </TabsContent>
      {owners && (
        <TabsContent value="owners" className="min-w-0 space-y-4">
          <OwnerReport revision={revision} reload={refresh} />
        </TabsContent>
      )}
      {showGrid && (
        <TabsContent value={view} className="min-w-0 space-y-4">
          {gridYear && (
            <div className="bg-muted inline-flex gap-1 rounded-lg p-1">
              {[false, true].map((multi) => (
                <Button
                  key={String(multi)}
                  size="sm"
                  variant={compare === multi ? "default" : "ghost"}
                  aria-pressed={compare === multi}
                  onClick={() => {
                    if (compare === multi) return;
                    setCompare(multi);
                    refresh();
                  }}
                >
                  {multi ? "多站对照" : "本站年报"}
                </Button>
              ))}
            </div>
          )}
          {!period.valid && (
            <div role="alert" className="panel flex flex-wrap items-center justify-center gap-2 p-6">
              起始月不能晚于结束月。
              <Button variant="outline" size="sm" onClick={() => setFilters({ ...filters, start: 1, end: 12 })}>
                重置为全年
              </Button>
            </div>
          )}
          {multiStation && (
            <GridComparison
              filters={filters}
              revision={revision}
              reload={refresh}
              reset={() => setFilters({ ...filters, status: "all" })}
            />
          )}
          {!multiStation && period.valid && !grid.data && <Pending {...grid} />}
          {!multiStation && gridMismatch && (
            <Pending error="报表与当前站点或年度不一致，请重新读取。" reload={grid.reload} />
          )}
          {!multiStation && grid.data && !gridMismatch && (
            <GridResults
              report={grid.data}
              label={period.label}
              annual={gridYear}
              filters={filters}
              reset={() => setFilters({ ...filters, status: "all" })}
              visit={(periodMonth) => {
                update({ month: periodMonth });
                switchView("grid-month");
              }}
            />
          )}
        </TabsContent>
      )}
    </Tabs>
  );
}
