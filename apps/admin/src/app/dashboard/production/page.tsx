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
import { type ApprovalRequest, requestPath } from "./preapproval";
import { type Production, type ProductionTask, taskLabel, versionedPlans } from "./production";
import { RequestPanel } from "./request-panel";
import { TaskList } from "./task-list";

const feedback = {
  assigned: "已调整计划日期",
  submitted: "已提交执行结果，等待审核",
  returned: "已退回运行员补充",
  archived: "已审核归档",
};

export default function Page() {
  const { station, role } = useStation();
  const resource = useResource<Production>(role, stationPath(station.id, "production"));
  const [tab, setTab] = useState("");
  const [planId, setPlanId] = useState("");
  const data = resource.data;
  const versioned = data && versionedPlans(data.plans);
  const approvals = useResource<ApprovalRequest[]>(role, versioned ? requestPath(station.id) : null);
  const requests = approvals.data?.filter((row) => row.stationId === station.id);
  const focusStatus = role === "operator" ? "returned" : "pending";
  const execution = data?.tasks.filter((task) => task.status === "assigned" || task.status === "returned") ?? [];
  const review = data?.tasks.filter((task) => task.status === "submitted") ?? [];
  const initial = { operator: execution.length ? "execute" : "plans", reviewer: "review", manager: "history" };
  const view = tab && (tab !== "requests" || versioned) ? tab : initial[role];

  function refresh() {
    resource.reload();
    approvals.reload();
  }

  function requestSaved(request: ApprovalRequest) {
    setTab("requests");
    setPlanId(request.planId);
    refresh();
    const message = { pending: "已提请执行前预审", returned: "预审已退回，等待修改", approved: "预审已通过并下达工单" };
    toast.success(message[request.status], {
      description: `${request.taskId ? `工单 #${request.taskId.slice(-10)}` : `申请 #${request.id.slice(-10)}`} · ${request.startDate} 至 ${request.endDate}`,
    });
  }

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
        reload={refresh}
        detail={
          <>
            {station.name} · 虚构演示 · 生产任务与巡检分开，执行后审核结果{role === "manager" && " · 只读"}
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
              {versioned && (
                <TabsTrigger value="requests">
                  执行前预审
                  {requests && (
                    <span className="text-xs tabular-nums">
                      {role === "operator" ? "待改 " : "待审 "}
                      {requests.filter((row) => row.status === focusStatus).length}
                    </span>
                  )}
                </TabsTrigger>
              )}
              <TabsTrigger value="execute">
                任务执行<span className="text-xs tabular-nums">{execution.length}</span>
              </TabsTrigger>
              <TabsTrigger value="review">
                结果审核<span className="text-xs tabular-nums">{review.length}</span>
              </TabsTrigger>
              <TabsTrigger value="history">维护查询</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="plans">
            <PlanPanel
              plans={data.plans}
              initialId={planId}
              issued={issued}
              requestSaved={requests ? requestSaved : undefined}
              refresh={refresh}
              planSaved={(plan) => {
                setPlanId(plan.id);
                setTab("plans");
                resource.reload();
                toast.success("已保存生产方案", { description: `${plan.name} · V${plan.version}` });
              }}
            />
          </TabsContent>
          <TabsContent value="requests" className="min-w-0">
            {requests ? (
              <RequestPanel
                requests={requests}
                production={data}
                showPlans={() => setTab("plans")}
                saved={requestSaved}
                refresh={refresh}
              />
            ) : (
              <div className="panel space-y-3 p-4">
                {approvals.error && <p>执行前预审暂不可用。仍可按原流程直接下达并审核执行结果。</p>}
                <Pending {...approvals} />
              </div>
            )}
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
