"use client";

import { useState } from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { ArrowRight, ClipboardList, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useOperation, useResource } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";
import type { Plan, Task } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";

function Assign({ plan }: { plan: Plan }) {
  const { role, station, update } = useStation();
  const router = useRouter();
  const { busy, failure, execute } = useOperation();
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(show) => {
        if (!busy) setOpen(show);
      }}
    >
      <DialogTrigger asChild>
        <Button aria-label={`生成任务 · ${plan.name}`}>
          <Plus />
          生成任务
        </Button>
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!busy}
        onEscapeKeyDown={(e) => {
          if (busy) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>生成巡检任务</DialogTitle>
          <DialogDescription>将在{station.name}创建一条待填报任务。</DialogDescription>
        </DialogHeader>
        <div className="bg-muted/60 space-y-1 rounded-lg p-3">
          <span className="text-muted-foreground text-xs">方案编号 {plan.id}</span>
          <p className="font-medium">{plan.name}</p>
        </div>
        <Failure failure={failure} />
        <DialogFooter>
          <Button
            disabled={busy}
            onClick={() =>
              void execute(
                (signal) =>
                  jsonRequest<Task>(role, stationPath(station.id, "tasks"), signal, {
                    method: "POST",
                    body: { planId: plan.id },
                  }),
                (task) => {
                  setOpen(false);
                  update({ taskId: task.id });
                  toast.success("巡检任务已生成");
                  router.push("/dashboard/tasks");
                },
              )
            }
          >
            {busy ? "正在生成…" : "确认生成"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PlanList() {
  const { station, role } = useStation();
  const plans = useResource<Plan[]>(role, stationPath(station.id, "plans"));
  const tasks = useResource<Task[]>(role, stationPath(station.id, "tasks"));
  return (
    <div className="space-y-5">
      <PageHeading
        title="巡检方案"
        detail={station.name + (role === "operator" ? " · 选择方案生成巡检任务" : " · 仅运行员可生成任务")}
        reload={() => {
          plans.reload();
          tasks.reload();
        }}
      >
        <Button variant="outline" asChild>
          <Link href="/dashboard/tasks">
            巡检任务 <ArrowRight />
          </Link>
        </Button>
      </PageHeading>
      {!plans.data && <Pending {...plans} />}
      {tasks.error && <Pending {...tasks} />}
      {plans.data?.length === 0 && <Empty>当前站点还没有巡检方案</Empty>}
      <div className="grid gap-4 @2xl:grid-cols-2 @6xl:grid-cols-3">
        {plans.data?.map((plan) => {
          const issued = tasks.data?.filter((item) => item.planId === plan.id);
          return (
            <section key={plan.id} className="panel">
              <div className="flex items-center gap-3 p-5">
                <span className="grid size-10 place-items-center rounded-lg bg-blue-500/10 text-(--series-primary)">
                  <ClipboardList className="size-5" />
                </span>
                <div>
                  <h2 className="panel-title">{plan.name}</h2>
                  <p className="text-muted-foreground mt-0.5 text-xs">{plan.id}</p>
                </div>
              </div>
              <dl className="text-muted-foreground grid grid-cols-3 gap-2 px-5 pb-5 text-xs">
                {[
                  ["已生成", issued?.length],
                  ["未归档", issued?.filter((item) => item.status !== "archived").length],
                  ["已归档", issued?.filter((item) => item.status === "archived").length],
                ].map(([label, count]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd className="text-foreground mt-1 text-xl font-semibold tabular-nums">{count ?? "—"}</dd>
                  </div>
                ))}
              </dl>
              {role === "operator" && (
                <div className="flex justify-end border-t px-5 py-3">
                  <Assign plan={plan} />
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
