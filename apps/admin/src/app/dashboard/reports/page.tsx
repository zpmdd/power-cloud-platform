"use client";

import { useEffect, useEffectEvent } from "react";

import Link from "next/link";

import { ArrowRight, Download, Gauge, Scale, Target, Zap } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { monthLabel } from "@/lib/power";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { AnnualTable } from "./annual-table";
import {
  type AnnualReport,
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
  const { station, role, month } = useStation();
  const year = month.slice(0, 4);
  const monthly = useResource<MonthlyReport>(role, stationPath(station.id, `reports?month=${month}`));
  const annual = useResource<AnnualReport>(role, stationPath(station.id, `reports/annual?year=${year}`));
  const report = monthly.data;
  const row = annual.data?.months.find((item) => item.month === month);
  const sharedStatus = !report && !annual.data && monthly.error === annual.error;

  function refresh() {
    monthly.reload();
    annual.reload();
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
    report &&
    row &&
    (report.actualKwh !== row.actualKwh ||
      report.planKwh !== row.planKwh ||
      report.dayCount !== row.dayCount ||
      report.hasPlan !== row.hasPlan ||
      report.hasData !== row.hasData);

  return (
    <div className="space-y-5">
      <PageHeading title="电量报表" detail={<>{station.name} · 发电量统计（kWh）</>} reload={refresh}>
        <MonthSelect />
        {report && (report.hasPlan || report.hasData) && !mismatch ? (
          <Button asChild>
            <a href={monthlyCsv(report)} download={`${station.id}-${month}-月报-虚构.csv`}>
              <Download />
              导出月报
            </a>
          </Button>
        ) : (
          <Button disabled>
            <Download />
            导出月报
          </Button>
        )}
      </PageHeading>
      {mismatch ? (
        <Pending error="月报与年报的当月数据不一致，请重新读取报表。" reload={refresh} />
      ) : (
        <>
          {report && <MonthSummary report={report} cumulative={row?.cumulative} />}
          {!report && !sharedStatus && <Pending {...monthly} />}
          <AnnualTable
            key={year}
            report={annual.data}
            error={annual.error}
            reload={sharedStatus ? refresh : annual.reload}
          />
        </>
      )}
      <p className="text-muted-foreground text-xs leading-5">
        本报表仅统计虚构样例的发电量，未分列上网、限电和故障损失。实际电量按当前日报汇总，修订后可刷新核对。
      </p>
    </div>
  );
}
