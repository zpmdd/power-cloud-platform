"use client";

import { Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import Link from "next/link";

import { ArrowRight, Download, Gauge, Scale, Target, Zap } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { isSnapshot, stationPath } from "@/lib/api";
import { monthLabel } from "@/lib/power";

import { FileButton, MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { MenuDestination, useMenuApplication } from "../_components/workspace/menu-application";
import styles from "../energy/energy.module.css";
import { AnnualTable } from "./annual-table";
import { GridComparison } from "./grid-comparison-table";
import { GridReconciliation, gridExportExpired } from "./grid-reconciliation-panel";
import {
  GridFilters,
  type GridReport,
  GridResults,
  GridYear,
  gridPeriod,
  hasGridData,
  initialFilters,
  initialReport,
  progress,
  useReportFilter,
} from "./grid-report";
import { validMetric } from "./owner-data";
import { OwnerReport } from "./owner-report";
import { ProductionTables } from "./production-tables";
import {
  type AnnualReport,
  comparableAnnual,
  daysInMonth,
  figures,
  type MonthlyReport,
  matchesAnnual,
  monthlyCsv,
  monthStatus,
  type Summary,
  validComparison,
  validGeneration,
} from "./report";

// 完成情况筛选可跳过月份。未筛选时须返回完整区间，筛选后也不能混入其他站月或重复行。
function matchesGrid(report: GridReport | null, stationId: string, period: ReturnType<typeof gridPeriod>) {
  const { year, start, end, status } = period;
  if (
    report?.stationId !== stationId ||
    report.year !== year ||
    !Array.isArray(report.months) ||
    !report.months.every(Boolean) ||
    (status === "all" && report.months.length !== end - start + 1)
  ) {
    return false;
  }
  function validRow(row: GridReport["total"], days: number) {
    const supplied = row?.metrics?.export;
    const received = row?.metrics?.import;
    return (
      supplied &&
      received &&
      row.calendarDays === days &&
      validMetric(supplied, days, true) &&
      validMetric(received, days, true) &&
      validComparison(supplied, true)
    );
  }
  let previous = start - 1;
  let totalDays = 0;
  for (const row of report.months) {
    if (typeof row.month !== "string") return false;
    const current = Number(row.month.slice(5));
    const days = daysInMonth(row.month);
    if (
      !Number.isInteger(current) ||
      current <= previous ||
      current > end ||
      row.month !== `${year}-${String(current).padStart(2, "0")}` ||
      !validRow(row, days) ||
      (status !== "all" && progress(row.metrics.export) !== status)
    ) {
      return false;
    }
    previous = current;
    totalDays += days;
  }
  return validRow(report.total, totalDays);
}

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
      <dl data-energy-metrics="" className="grid grid-cols-2 @4xl:grid-cols-4">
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
  const kind: string | undefined = useBusinessView();
  return (
    <div className={styles.page}>
      {kind === "generation-month" || kind === "generation-year" || kind === "monthly-analysis" ? (
        <ProductionTables kind={kind} key={kind} />
      ) : (
        <Reports key={kind} entry={kind} />
      )}
    </div>
  );
}

function Reports({ entry }: { entry?: string }) {
  const { station, role, month, update } = useStation();
  const menu = useMenuApplication();
  const previousMonth = useRef(month);
  const tabList = useRef<HTMLDivElement>(null);
  const searchTab = useRef<string | undefined>(undefined);
  const initial = initialReport(entry);
  const ownersOnly = initial === "owners";
  const legacy = initial === "generation";
  const [view, setView] = useState<string>(initial);
  const [filters, setFilters] = useReportFilter(initialFilters);
  const [revision, setRevision] = useState(0);
  const [compare, setCompare] = useState(false);
  const generation = view === "generation";
  const gridYear = view === "grid-year";
  const showGrid = gridYear || view === "grid-month";
  const multiStation = gridYear && compare;
  const owners = view === "owners";
  const year = month.slice(0, 4);
  const monthly = useResource<MonthlyReport | null>(
    role,
    generation ? stationPath(station.id, `reports?month=${month}`) : null,
  );
  const annual = useResource<AnnualReport>(
    role,
    generation ? stationPath(station.id, `reports/annual?year=${year}`) : null,
    month,
  );
  const period = gridPeriod(month, gridYear, filters);
  const grid = useResource<GridReport>(
    role,
    showGrid && !multiStation && period.valid ? stationPath(station.id, `reports/grid?${period.query}`) : null,
    month,
  );
  const gridMismatch = grid.data !== undefined && !matchesGrid(grid.data, station.id, period);
  const snapshot = !gridMismatch && isSnapshot(grid.data?.snapshot) ? grid.data.snapshot : undefined;
  const report = monthly.data;
  const invalidYear = annual.data !== undefined && !matchesAnnual(annual.data, station.id, year);
  const yearReport = annual.data && !invalidYear ? comparableAnnual(annual.data) : undefined;
  const row = yearReport?.months.find((item) => item.month === month);
  const sharedStatus = !report && !annual.data && monthly.error === annual.error;

  function refresh() {
    monthly.reload();
    annual.reload();
    grid.reload();
    setRevision((value) => value + 1);
  }

  // 月份和年度由工作台统一更新，仅在切换生效后撤销旧定位。
  useLayoutEffect(() => {
    if (previousMonth.current === month) return;
    previousMonth.current = month;
    menu?.prepareSearch();
  }, [month, menu]);

  function switchView(next: string) {
    menu?.prepareSearch();
    setView(next);
    setCompare(false);
    refresh();
  }

  useLayoutEffect(() => {
    // 菜单核对晚于搜索框关闭时，只跟随仍在本组旧页签上的焦点。
    if (searchTab.current !== view) return;
    searchTab.current = undefined;
    const list = tabList.current;
    if (list?.querySelector('[role="tab"][aria-selected="false"]:focus')) {
      list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    }
  }, [view]);

  const onVisibilityChange = useEffectEvent(() => {
    if (document.visibilityState === "visible") refresh();
  });
  useEffect(() => {
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  // 两次查询之间可能有日报被修订，避免把不同版本的当月值和累计值放在一起。
  const mismatch =
    invalidYear ||
    (report !== undefined &&
      (report?.stationId !== station.id || report.month !== month || !validGeneration(report, daysInMonth(month)))) ||
    (report != null &&
      row !== undefined &&
      (report.actualKwh !== row.actualKwh ||
        report.planKwh !== row.planKwh ||
        report.dayCount !== row.dayCount ||
        report.hasPlan !== row.hasPlan ||
        report.hasData !== row.hasData ||
        report.deviationKwh !== row.deviationKwh ||
        report.completionRate !== row.completionRate));

  return (
    <Tabs value={view} onValueChange={switchView} className="min-w-0 gap-4">
      {legacy && (
        <Suspense fallback={null}>
          <MenuDestination
            section="reports"
            onSelect={(next) => {
              if (next === view) return;
              searchTab.current = next;
              switchView(next);
            }}
          />
        </Suspense>
      )}
      <PageHeading
        title="电量报表"
        detail={
          owners ? (
            "全部授权电站可选 · 同月发电量与上网电量对照"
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
            key={`${station.id}:${period.query}:${snapshot ?? ""}`}
            path={snapshot ? stationPath(station.id, `reports/grid/export?${period.query}&snapshot=${snapshot}`) : ""}
            filename={`${station.id}-${period.filename}`}
            isExpired={gridYear ? undefined : gridExportExpired}
            disabled={!snapshot || !grid.data?.months.length || !hasGridData(grid.data.total)}
          />
        )}
        {generation &&
          (report && row && (report.hasPlan || report.hasData) && !mismatch ? (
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
      {!ownersOnly && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <TabsList
            ref={tabList}
            aria-label="电量报表类型"
            className="max-w-full flex-wrap group-data-horizontal/tabs:h-auto"
          >
            {legacy && <TabsTrigger value="generation">发电量报表</TabsTrigger>}
            <TabsTrigger value="grid-month">上网月报</TabsTrigger>
            <TabsTrigger value="grid-year">上网年报</TabsTrigger>
            {legacy && <TabsTrigger value="owners">业主对照</TabsTrigger>}
          </TabsList>
          {showGrid && <GridFilters annual={gridYear} value={filters} change={setFilters} />}
        </div>
      )}
      {(multiStation || (owners && legacy)) && (
        <p className="text-muted-foreground text-sm">切换报表类型会清除此表的分站筛选，工作台电站保持不变。</p>
      )}
      {view === "grid-month" && !gridMismatch && !!grid.data?.months.length && (
        <p role="status" className="text-muted-foreground text-sm">
          可在下方“月度分析与逐日核对”查看本站当月的每日差额。
        </p>
      )}
      <TabsContent value="generation" className="min-w-0 space-y-5">
        {mismatch ? (
          <Pending error="月报与年报的当月数据不一致，请重新读取报表。" reload={refresh} />
        ) : (
          <>
            {report && <MonthSummary report={report} cumulative={row?.cumulative} />}
            {!report && !sharedStatus && <Pending error={monthly.error} reload={refresh} />}
            <AnnualTable key={year} report={yearReport} error={annual.error} reload={refresh} />
          </>
        )}
        <p className="text-muted-foreground text-xs leading-5">
          发电量按虚构样例的生产日报汇总，修订后可刷新核对。上网月报和年报使用独立的上网计划与读数。
        </p>
      </TabsContent>
      {ownersOnly && <OwnerReport revision={revision} reload={refresh} />}
      {legacy && owners && (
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
                    menu?.prepareSearch();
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
          {!multiStation && period.valid && grid.data === undefined && <Pending {...grid} />}
          {!multiStation && gridMismatch && (
            <Pending error="上网报表数据不完整或与所选电站、月份、完成情况不符，请重新读取。" reload={grid.reload} />
          )}
          {!multiStation && grid.data && !gridMismatch && !snapshot && (
            <p role="status" className="text-muted-foreground text-sm">
              {grid.data.snapshot === undefined
                ? "当前服务未提供报表快照，可查阅数据，暂不能导出 CSV。"
                : "报表快照格式异常，暂不能导出 CSV，请刷新数据后重试。"}
            </p>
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
          {/* 正常加载保留上次核对，失败、错站或筛选无结果时卸载并清空对照。 */}
          {view === "grid-month" && grid.error === undefined && !gridMismatch && grid.data?.months.length !== 0 && (
            <GridReconciliation
              key={`${role}:${station.id}:${month}:${period.query}`}
              report={grid.data}
              query={period.query}
              unit={filters.unit}
              refresh={refresh}
            />
          )}
        </TabsContent>
      )}
    </Tabs>
  );
}
