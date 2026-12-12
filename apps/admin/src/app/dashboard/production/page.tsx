"use client";

import { useState } from "react";

import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { PlanPanel } from "./plan-panel";
import type { Production, ProductionTask } from "./production";
import { TaskList } from "./task-list";

const feedback = {
  assigned: "已下达生产任务",
  submitted: "已提交审核",
  returned: "已退回运行员补充",
  archived: "已审核归档",
};

export default function Page() {
  const { station, role } = useStation();
  const resource = useResource<Production>(role, stationPath(station.id, "production"));
  const [tab, setTab] = useState("");
  const data = resource.data;
  const execution = data?.tasks.filter((task) => task.status === "assigned" || task.status === "returned") ?? [];
  const review = data?.tasks.filter((task) => task.status === "submitted") ?? [];
  const initial = { operator: execution.length ? "execute" : "plans", reviewer: "review", manager: "history" };
  const view = tab || initial[role];

  function saved(task: ProductionTask) {
    if (!data) return;
    const created = task.status === "assigned";
    const tasks = created ? [task, ...data.tasks] : data.tasks.map((row) => (row.id === task.id ? task : row));
    resource.replace({ ...data, tasks });
    setTab(created ? "execute" : view);
    toast.success(feedback[task.status], { description: `${task.title} · ${task.startDate}` });
  }

  return (
    <div className="space-y-5">
      <PageHeading
        title="生产计划任务"
        reload={resource.reload}
        detail={
          <>
            {station.name} · 虚构演示 · 非巡检任务，执行后审核{role === "manager" && " · 只读"}
          </>
        }
      >
        {data && view !== "plans" && role === "operator" && (
          <Button onClick={() => setTab("plans")}>
            <Plus />
            按方案下达
          </Button>
        )}
      </PageHeading>
      {!data ? (
        <Pending {...resource} />
      ) : (
        <Tabs value={view} onValueChange={setTab} className="min-w-0 gap-4">
          <div className="overflow-x-auto border-b">
            <TabsList variant="line" aria-label="生产计划任务" className="mb-0.5 gap-2 @lg:gap-4">
              <TabsTrigger value="plans">生产方案</TabsTrigger>
              <TabsTrigger value="execute">
                任务执行<span className="text-xs tabular-nums">{execution.length}</span>
              </TabsTrigger>
              <TabsTrigger value="review">
                任务审核<span className="text-xs tabular-nums">{review.length}</span>
              </TabsTrigger>
              <TabsTrigger value="history">维护查询</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="plans">
            <PlanPanel plans={data.plans} saved={saved} refresh={resource.reload} />
          </TabsContent>
          {(["execute", "review", "history"] as const).map((mode) => (
            <TabsContent key={mode} value={mode} className="min-w-0">
              <TaskList
                mode={mode}
                data={data}
                rows={{ execute: execution, review, history: data.tasks }[mode]}
                saved={saved}
                refresh={resource.reload}
              />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  );
}
