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
import { type Production, type ProductionTask, taskLabel } from "./production";
import { TaskList } from "./task-list";

const feedback = {
  assigned: "已调整计划日期",
  submitted: "已提交审核",
  returned: "已退回运行员补充",
  archived: "已审核归档",
};

export default function Page() {
  const { station, role } = useStation();
  const resource = useResource<Production>(role, stationPath(station.id, "production"));
  const [tab, setTab] = useState("");
  const [planId, setPlanId] = useState("");
  const data = resource.data;
  const execution = data?.tasks.filter((task) => task.status === "assigned" || task.status === "returned") ?? [];
  const review = data?.tasks.filter((task) => task.status === "submitted") ?? [];
  const initial = { operator: execution.length ? "execute" : "plans", reviewer: "review", manager: "history" };
  const view = tab || initial[role];

  function issued(tasks: ProductionTask[]) {
    // A retry can return the original receipt even if the tasks have moved on.
    setTab("execute");
    resource.reload();
    toast.success(`已下达 ${tasks.length} 条生产任务`, {
      description: tasks.length === 1 ? taskLabel(tasks[0]) : station.name,
    });
  }

  function saved(task: ProductionTask) {
    if (!data) return;
    if (data.tasks.some((row) => row.id === task.id)) {
      resource.replace({ ...data, tasks: data.tasks.map((row) => (row.id === task.id ? task : row)) });
    } else resource.reload();
    setTab(view);
    toast.success(feedback[task.status], { description: taskLabel(task) });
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
            <PlanPanel
              plans={data.plans}
              initialId={planId}
              issued={issued}
              refresh={resource.reload}
              planSaved={(plan) => {
                setPlanId(plan.id);
                setTab("plans");
                resource.reload();
                toast.success("已保存生产方案", { description: `${plan.name} · V${plan.version}` });
              }}
            />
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
