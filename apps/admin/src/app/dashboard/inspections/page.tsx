"use client";

import { useState } from "react";

import Link from "next/link";

import { ChartColumn, ClipboardList } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { Plan } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { InspectionFilters } from "./filters";
import { defaultFilters, type Filters, type InspectionList, inspectionQuery, type Report } from "./inspection";
import { ExecutionReport, Overview } from "./statistics";
import { TaskTable } from "./tasks";

export default function InspectionsPage() {
  const { station, role, month } = useStation();
  const [filters, setFilters] = useState(() => defaultFilters(month));
  const [view, setView] = useState("tasks");
  const query = inspectionQuery(filters);
  const plans = useResource<Plan[]>(role, stationPath(station.id, "plans"));
  // 各视图使用同一份响应中的汇总和明细，避免并发派单时混用两个时点的统计。
  const path = view === "report" ? "inspections/report" : "inspections";
  const result = useResource<InspectionList | Report>(role, stationPath(station.id, path + query));
  const data = result.data;

  function apply(next: Filters) {
    if (inspectionQuery(next) === query) result.reload();
    setFilters(next);
  }

  function refresh() {
    plans.reload();
    result.reload();
  }

  return (
    <Tabs value={view} onValueChange={setView} className="min-w-0 gap-4">
      <PageHeading title="巡检统计与追溯" detail={`${station.name} · 只读 · 按东八区派单日期统计`} reload={refresh}>
        <TabsList aria-label="巡检视图">
          <TabsTrigger value="tasks" className="px-3">
            <ClipboardList />
            任务明细
          </TabsTrigger>
          <TabsTrigger value="report" className="px-3">
            <ChartColumn />
            执行报表
          </TabsTrigger>
        </TabsList>
      </PageHeading>
      {plans.data ? (
        <InspectionFilters key={query} plans={plans.data} applied={filters} apply={apply} />
      ) : (
        <Pending {...plans} />
      )}
      {plans.data && !data && <Pending {...result} />}
      {plans.data && data && (
        <>
          <Overview summary={data.summary} />
          <TabsContent value="tasks" className="min-w-0">
            {"items" in data &&
              (data.items.length ? (
                <TaskTable tasks={data.items} refresh={result.reload} />
              ) : (
                <div className="panel">
                  <Empty>
                    {query ? "没有符合查询条件的巡检任务" : "本站暂无巡检任务"}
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
              ))}
          </TabsContent>
          <TabsContent value="report" className="min-w-0">
            {"byPlan" in data && <ExecutionReport report={data} />}
          </TabsContent>
        </>
      )}
      <p className="text-muted-foreground text-xs leading-relaxed">
        虚构演示数据。任务提交过一次即计为已执行，退回后重提不重复计数。状态和退回次数统计至本次查询时。
      </p>
    </Tabs>
  );
}
