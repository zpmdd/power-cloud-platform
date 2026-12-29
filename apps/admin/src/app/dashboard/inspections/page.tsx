"use client";

import { useState } from "react";

import Link from "next/link";

import { Info } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { Plan } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { ReportStation } from "../_components/report-station";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { BusinessContext, useBusinessView } from "../_components/workspace/business-view";
import { RowInfo } from "../organization/list-tools";
import { MonthlyExecution } from "./execution";
import { InspectionFilters } from "./filters";
import {
  defaultFilters,
  type Filters,
  type InspectionList,
  inspectionQuery,
  matchingCounts,
  type Report,
  validInspectionList,
} from "./inspection";
import { ExecutionReport, Overview } from "./statistics";
import { TaskTable } from "./tasks";
import { WorkExecution } from "./work-execution";

export default function InspectionsPage() {
  const { station, role, month } = useStation();
  const [filters, setFilters] = useState(() => defaultFilters(month));
  const entry = useBusinessView();
  const [view, setView] = useState(entry === "execution" ? "execution" : "tasks");
  const monthly = view === "execution";
  const query = inspectionQuery(filters);
  const plans = useResource<Plan[]>(role, monthly ? null : stationPath(station.id, "plans"));
  // 各视图使用同一份响应中的汇总和明细，避免并发派单时混用两个时点的统计。
  const path = view === "report" ? "inspections/report" : "inspections";
  const result = useResource<InspectionList | Report>(role, monthly ? null : stationPath(station.id, path + query));
  const data = result.data;
  const [retained, setRetained] = useState(false);
  const wrongStation =
    data &&
    (data.stationId !== station.id ||
      ("items" in data
        ? !validInspectionList(data, station.id)
        : !matchingCounts(data.summary, data.byMonth) || !matchingCounts(data.summary, data.byPlan)));
  const withdrawals = data && "items" in data && data.withdrawnItems?.length ? data.withdrawnItems : undefined;

  function apply(next: Filters) {
    if (inspectionQuery(next) === query) result.reload();
    setRetained(false);
    setFilters(next);
  }

  function refresh() {
    plans.reload();
    result.reload();
  }

  return (
    <Tabs value={view} onValueChange={setView} className="min-w-0 gap-3">
      {/* 共用统计模块保留原入口和页签，标题与当前菜单一致。 */}
      <BusinessContext.Provider value={undefined}>
        <PageHeading
          title={entry === "execution" ? "任务执行统计" : "巡检统计与追溯"}
          detail={
            <div className="flex items-center gap-1">
              <span>{monthly ? "生产按计划开始月 · 巡检按派单月" : `${station.name} · 只读`} · 虚构演示</span>
              <RowInfo label="统计口径" icon={<Info />}>
                <p>巡检按东八区首次派单日期统计，已撤派单单独留存。</p>
                {monthly ? (
                  <>
                    <p>已完成指审核归档，未审核指提交待审，执行中含待填报和已退回。</p>
                    {entry === "execution" && (
                      <p>组织按当前站档分组。无有效任务时月表前四格留空，撤派分列以原记录为准。</p>
                    )}
                  </>
                ) : (
                  <p>日期含首尾，可只填一端。计划期有重叠即匹配，须同时满足派单条件。工作计划按全名匹配。</p>
                )}
                <p>已执行按提交过的任务计，重提不重复计数。状态和退回次数以本次查询为准。</p>
              </RowInfo>
            </div>
          }
          reload={monthly ? undefined : refresh}
        >
          <TabsList
            aria-label="巡检视图"
            className="max-w-full flex-wrap gap-1 group-data-horizontal/tabs:h-auto [&_button]:min-h-8 @md:[&_button]:px-3"
          >
            <TabsTrigger value="tasks">任务明细</TabsTrigger>
            <TabsTrigger value="report">执行报表</TabsTrigger>
            <TabsTrigger value="execution">任务执行统计</TabsTrigger>
          </TabsList>
        </PageHeading>
      </BusinessContext.Provider>
      <TabsContent
        value="execution"
        className="min-w-0 space-y-3 [&>fieldset_button]:h-[36px] [&>fieldset_button]:py-0 [&>fieldset_button]:text-(length:--work-body)"
      >
        {entry === "execution" ? (
          <WorkExecution />
        ) : (
          <ReportStation>{({ station: selected }) => <MonthlyExecution station={selected} />}</ReportStation>
        )}
      </TabsContent>
      {!monthly &&
        (plans.data ? (
          <InspectionFilters
            key={query}
            plans={plans.data}
            historicalPlanIds={wrongStation ? [] : data?.historicalPlanIds}
            workPlans={wrongStation ? [] : data?.workPlans}
            applied={filters}
            apply={apply}
          />
        ) : (
          <Pending {...plans} />
        ))}
      {plans.data && !data && <Pending {...result} />}
      {wrongStation && <Pending error="查询结果与当前站点、明细或汇总不符，请重新查询。" reload={refresh} />}
      {plans.data && data && !wrongStation && (
        <>
          <Overview summary={data.summary} showDistribution={view === "tasks" && !(withdrawals && retained)} />
          {filters.status === "assigned" && data.summary.withdrawnCount !== undefined && (
            <p className="text-muted-foreground text-(length:--work-label)">按原派单阶段筛选，已撤派单不计入待填报。</p>
          )}
          <TabsContent value="tasks" className="min-w-0 space-y-3">
            {withdrawals && (
              <Button size="sm" variant="outline" aria-pressed={retained} onClick={() => setRetained(!retained)}>
                {retained ? "返回有效清单" : `查看撤派留存（${withdrawals.length}）`}
              </Button>
            )}
            {withdrawals && retained ? (
              <TaskTable key="retained" tasks={withdrawals} refresh={result.reload} />
            ) : (
              "items" in data &&
              (data.items.length ? (
                <TaskTable tasks={data.items} refresh={result.reload} />
              ) : (
                <div className="panel">
                  <Empty>
                    {query ? "没有符合查询条件的有效巡检任务" : "本站暂无有效巡检任务"}
                    {query && (
                      <Button variant="outline" size="sm" onClick={() => apply(defaultFilters(month))}>
                        清除筛选
                      </Button>
                    )}
                    {!query && role === "operator" && (
                      <Button asChild variant="outline">
                        <Link href="/dashboard/plans">查看巡检方案</Link>
                      </Button>
                    )}
                  </Empty>
                </div>
              ))
            )}
          </TabsContent>
          <TabsContent value="report" className="min-w-0">
            {"byPlan" in data && <ExecutionReport report={data} />}
          </TabsContent>
        </>
      )}
    </Tabs>
  );
}
