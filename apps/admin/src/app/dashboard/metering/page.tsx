"use client";

import { useRef, useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { MonthSelect, PageHeading } from "../_components/controls";
import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import styles from "../energy/energy.module.css";
import { GridYear } from "../reports/grid-report";
import { YearReport } from "./annual";
import { Choice, Overview } from "./controls";
import { Daily } from "./daily";
import { type Annual, type Kind, type Monthly, type Target, types, type Unit } from "./metering";
import { MonthReport } from "./monthly";
import { PlanList } from "./plan-list";
import type { PlanCheck } from "./plan-trace";
import { ReadingDialog } from "./reading-dialog";

const months = Array.from({ length: 12 }, (_, i) => i + 1);
const units = { "万 kWh": "万 kWh", kWh: "kWh" };

export default function Page() {
  const { role, station, month, update } = useStation();
  const entry = useBusinessView();
  const [view, setView] = useState(entry === "generation-plan" ? "plans" : "month");
  const [kind, setKind] = useState<Kind>("export");
  const [unit, setUnit] = useState<Unit>("万 kWh");
  const [start, setStart] = useState("1");
  const [end, setEnd] = useState("12");
  const [target, setTarget] = useState<Target>();
  const planTrigger = useRef<HTMLElement | null>(null);
  function openPlan(next: Target) {
    // 空月核对后会更换弹窗，保留月表或年表的原入口。
    const active = document.activeElement;
    planTrigger.current = active instanceof HTMLElement ? active : null;
    setTarget(next);
  }
  const reloadRange = useRef<(() => void) | null>(null);
  const year = month.slice(0, 4);
  const plans = view === "plans";
  const isAnnual = view === "annual";
  const monthly = useResource<Monthly | null>(
    role,
    isAnnual || plans ? null : stationPath(station.id, `metering?month=${month}`),
  );
  const annualPath = stationPath(station.id, `metering/annual?year=${year}&startMonth=${start}&endMonth=${end}`);
  const annual = useResource<(Annual & { stationId: string }) | null>(role, isAnnual ? annualPath : null, month);
  function inRange(report: Annual & { stationId: string }) {
    return (
      report.stationId === station.id &&
      report.year === year &&
      Array.isArray(report.months) &&
      report.months.length === Number(end) - Number(start) + 1 &&
      report.months.every((row, i) => row.month === `${year}-${String(Number(start) + i).padStart(2, "0")}`)
    );
  }
  const checkAnnual: PlanCheck = async (trace, signal) => {
    const current = await jsonRequest<Annual & { stationId: string }>(role, annualPath, signal);
    const row = current.months.find((item) => item.month === trace.period);
    if (
      !inRange(current) ||
      !row ||
      row.exportPlanVersion !== trace.activeVersion ||
      row.metrics.export.planKwh !== trace.activeKwh
    )
      throw new ApiError("原区间年报与重录回执不符，请刷新后核对原月。", 409);
    return () => {
      annual.replace(current);
      setTarget(undefined);
    };
  };
  const data = monthly.data;
  const report = annual.data;
  let error = isAnnual ? annual.error : monthly.error;
  if (
    data !== undefined &&
    (data?.stationId !== station.id ||
      data.month !== month ||
      !Array.isArray(data.days) ||
      data.days.some((row) => typeof row.date !== "string" || !row.date.startsWith(`${month}-`)))
  ) {
    error = "月报的电站或日期与当前选择不符，请重新加载。";
  }
  if (report !== undefined && (!report || !inRange(report))) {
    error = "年报的电站或月份范围与当前选择不符，请重新加载。";
  }
  const summary = isAnnual ? report?.total : data;

  function refresh() {
    setTarget(undefined);
    monthly.reload();
    annual.reload();
  }
  return (
    <div className={`${styles.page} space-y-4`}>
      <PageHeading
        title="发电计划与计量"
        detail={role !== "operator" && "只读"}
        reload={plans ? undefined : () => (reloadRange.current ?? refresh)()}
      >
        {!plans && (
          <>
            {isAnnual ? <GridYear /> : <MonthSelect />}
            <Choice label="电量单位" value={unit} options={units} change={(value) => setUnit(value as Unit)} />
          </>
        )}
      </PageHeading>
      <Tabs className="min-w-0 gap-4" value={view} onValueChange={setView}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList aria-label="电量报表" className="max-w-full flex-wrap group-data-horizontal/tabs:h-auto">
            {entry === "generation-plan" && <TabsTrigger value="plans">发电计划</TabsTrigger>}
            <TabsTrigger value="month">月度分析</TabsTrigger>
            <TabsTrigger value="daily">生产日报</TabsTrigger>
            <TabsTrigger value="annual">年度计划与实绩</TabsTrigger>
          </TabsList>
          {!plans && view !== "daily" && (
            <div data-energy-fields="grid">
              {isAnnual && (
                <div data-energy-field="">
                  <span>月份范围</span>
                  <div data-energy-range="">
                    <Choice
                      label="起始月"
                      value={start}
                      change={setStart}
                      options={Object.fromEntries(months.filter((n) => n <= Number(end)).map((n) => [n, `${n} 月`]))}
                    />
                    <span className="text-muted-foreground text-xs">至</span>
                    <Choice
                      label="结束月"
                      value={end}
                      change={setEnd}
                      options={Object.fromEntries(months.filter((n) => n >= Number(start)).map((n) => [n, `${n} 月`]))}
                    />
                  </div>
                </div>
              )}
              <div data-energy-field="">
                <span>电量口径</span>
                <Choice label="电量口径" value={kind} options={types} change={(value) => setKind(value as Kind)} />
              </div>
            </div>
          )}
        </div>
        {plans && (
          <TabsContent value="plans" className="min-w-0">
            <PlanList />
          </TabsContent>
        )}
        {!plans && (!summary || error) && <Pending error={error} reload={refresh} />}
        {!error && summary && view !== "daily" && <Overview summary={summary} kind={kind} unit={unit} />}
        {!error && !plans && !isAnnual && (
          <>
            <TabsContent value="month" className="space-y-4">
              <MonthReport
                key={month}
                data={data}
                kind={kind}
                choose={setKind}
                unit={unit}
                open={openPlan}
                daily={() => setView("daily")}
              />
            </TabsContent>
            <TabsContent value="daily">
              <Daily key={month} reloadRange={reloadRange} data={data} unit={unit} open={setTarget} refresh={refresh} />
            </TabsContent>
          </>
        )}
        {!error && report && (
          <TabsContent value="annual">
            <YearReport
              data={report}
              unit={unit}
              kind={kind}
              refresh={refresh}
              open={openPlan}
              visit={(period) => {
                update({ month: period });
                setView("month");
              }}
            />
          </TabsContent>
        )}
      </Tabs>
      {target && (
        <ReadingDialog
          target={target}
          onCloseAutoFocus={
            target.kind === "plans" && target.version === null
              ? (event) => restoreButtonFocus(planTrigger.current, event)
              : undefined
          }
          unit={unit}
          close={() => setTarget(undefined)}
          refresh={refresh}
          checkPlan={isAnnual ? checkAnnual : undefined}
        />
      )}
    </div>
  );
}
