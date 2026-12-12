import { useState } from "react";

import { useRouter } from "next/navigation";

import { Plus } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperation } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { canAssign, createTask, type PlanRow } from "./plan-data";

export function Assign({ plan, reload }: { plan: PlanRow; reload: () => void }) {
  const { role, station, update } = useStation();
  const router = useRouter();
  const { busy, failure, execute } = useOperation();
  const [open, setOpen] = useState(false);
  const blocked = busy || Boolean(failure?.conflict);
  if (!canAssign(role, plan)) return null;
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
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>生成巡检任务</DialogTitle>
          <DialogDescription>将在{station.name}创建一条待填报任务。</DialogDescription>
        </DialogHeader>
        <div className="bg-muted/60 space-y-1 rounded-lg p-3 [overflow-wrap:anywhere]">
          <span className="text-muted-foreground text-xs">方案编号 {plan.id}</span>
          <p className="font-medium">{plan.name}</p>
          {"legacy" in plan ? (
            <p className="text-muted-foreground text-xs">旧版方案无版本信息，无法指定计划日期。</p>
          ) : (
            <p className="text-muted-foreground text-xs">
              方案 V{plan.version} · {plan.cycle} · 关联 {plan.bindings.length} 项标准
            </p>
          )}
        </div>
        <form
          id="create-inspection"
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (blocked) return;
            const date = String(new FormData(event.currentTarget).get("plannedDate") ?? "");
            void execute(
              (signal) => createTask(role, station.id, plan, date, signal),
              (task) => {
                setOpen(false);
                update({ taskId: task.id });
                if (!("legacy" in plan) && task.planVersion !== plan.version) {
                  toast.warning("巡检任务已生成，服务未确认方案版本，请核对任务中的巡检项目和计划日期。");
                } else if (date && task.plannedDate !== date) {
                  toast.warning("巡检任务已生成，服务未确认所选计划日期，请在任务中核对。");
                } else {
                  toast.success("巡检任务已生成");
                }
                router.push("/dashboard/tasks");
              },
            );
          }}
        >
          {!("legacy" in plan) && (
            <>
              <Label htmlFor="planned-date">计划日期（选填）</Label>
              <Input
                id="planned-date"
                type="date"
                name="plannedDate"
                min="0001-01-01"
                max="9999-12-31"
                disabled={blocked}
              />
              <p className="text-muted-foreground text-xs">留空时按派单当天（北京时间）安排。</p>
            </>
          )}
        </form>
        <Failure failure={failure} onRefresh={reload} />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
            取消
          </Button>
          <Button type="submit" form="create-inspection" disabled={blocked}>
            {busy ? "正在生成…" : "确认生成"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
