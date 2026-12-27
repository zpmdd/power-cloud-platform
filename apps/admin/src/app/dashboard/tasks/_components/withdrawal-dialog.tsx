import { useState } from "react";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { Task } from "@/lib/power";

import { restoreButtonFocus } from "../../_components/return-focus";
import { useStation } from "../../_components/scope";
import { Pending } from "../../_components/state";
import { inspectionTime } from "../../inspections/inspection";
import { useTaskForm } from "../../production/task-dialog";
import type { AdjustableTask } from "./task-action";
import { type Confirmation, confirmed, type WithdrawalView, withdrawalCheck, withdrawInspection } from "./withdrawal";
import { taskCaption } from "./work-task";

type Props = {
  task: AdjustableTask;
  trigger: HTMLButtonElement;
  stale: boolean;
  close: () => void;
  refresh: () => void;
  verified: (active: Task[]) => void;
};

export function WithdrawalFacts({ task, check }: { task: AdjustableTask; check?: ReturnType<typeof withdrawalCheck> }) {
  const original = check?.original;
  return (
    <div className="bg-muted/60 space-y-1 rounded-lg p-3 text-sm tabular-nums">
      <p className="select-all">
        原单号　{task.id} · V{task.version}
      </p>
      <p>
        {task.workPlan} · 方案 {task.planId} V{task.planVersion} · {task.inspectionItems?.length} 项
      </p>
      <p>派发来源　{check?.source ?? "尚未核实"}</p>
      <p>首次派发　{inspectionTime(task.history[0].at)}</p>
      {original && (
        <p>
          首派计划　{original.plannedDate} 至 {original.plannedEndDate ?? original.plannedDate}
        </p>
      )}
      <p>
        所选计划　{task.plannedDate} 至 {task.plannedEndDate ?? task.plannedDate}
      </p>
    </div>
  );
}

export function WithdrawalDialog({ task, trigger, stale, close, refresh, verified }: Props) {
  const { station, role, actorId, username } = useStation();
  const [input, setInput] = useState<Confirmation>({
    reason: "",
    confirmedNotStarted: false,
    confirmedOfflineDrafts: false,
  });
  const changed = stale || station.id !== task.stationId || role !== "operator";
  const result = useResource<WithdrawalView>(
    role,
    changed ? null : stationPath(station.id, `tasks/${encodeURIComponent(task.id)}/withdrawal`),
    JSON.stringify([actorId, username, task.version, task.taskRevision]),
  );
  const form = useTaskForm({
    dirty: !!input.reason || input.confirmedNotStarted || input.confirmedOfflineDrafts,
    label: "巡检撤派核对",
    close,
    refresh,
    stale: changed,
  });
  const { data } = result;
  const check = data && withdrawalCheck(task, data);
  const ready = !!check?.original && confirmed(input) && !form.blocked;
  function confirm() {
    if (!data || !ready) return;
    form.submit(
      (signal) => withdrawInspection(signal, role, task, data, input),
      ({ saved, active }) => {
        toast.success(`巡检任务 #${saved.id} 已撤派，V${saved.version} 可在撤派留存中查看。`);
        verified(active);
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && form.requestClose()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere"
        showCloseButton={!form.busy}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle>核对单张巡检任务撤派</DialogTitle>
          <DialogDescription>
            {station.name}（{station.id}） · {taskCaption(task)}
          </DialogDescription>
        </DialogHeader>
        <WithdrawalFacts task={task} check={check} />
        {!data && !changed && <Pending {...result} />}
        {check?.issue && (
          <p role="status" className="text-sm">
            {check.issue}
          </p>
        )}
        {check?.original && (
          <fieldset disabled={form.blocked} className="min-w-0 space-y-3 text-sm">
            <p>
              撤派后退出有效清单，原号、计划、调期记录及历史引用只读留存。全站周月报按首派日计入累计和已撤派，不计入有效或已执行。
            </p>
            <label className="grid gap-1" htmlFor="inspection-withdraw-reason">
              撤派原因（必填，最多 1000 字）
              <Textarea
                id="inspection-withdraw-reason"
                required
                rows={3}
                value={input.reason}
                onChange={(event) => setInput({ ...input, reason: event.target.value })}
              />
            </label>
            {Array.from(input.reason).length > 1000 && (
              <p className="text-destructive" role="status">
                原因超过 1000 字，请精简。
              </p>
            )}
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                required
                className="mt-1"
                checked={input.confirmedNotStarted}
                onChange={(event) => setInput({ ...input, confirmedNotStarted: event.target.checked })}
              />
              我已核实本单现场尚未开工。
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                required
                className="mt-1"
                checked={input.confirmedOfflineDrafts}
                onChange={(event) => setInput({ ...input, confirmedOfflineDrafts: event.target.checked })}
              />
              我已与执行人员协调离线端和本单草稿。
            </label>
            <p className="text-muted-foreground text-xs">
              旧稿保留在原号原版。系统不会自动重派或通知终端，此确认不代表终端已收到撤派。
            </p>
          </fieldset>
        )}
        {form.error}
        <DialogFooter>
          <Button variant="outline" disabled={form.busy} onClick={form.requestClose}>
            {form.reload ? "关闭并刷新" : "取消"}
          </Button>
          <Button disabled={!ready} onClick={confirm}>
            {form.busy ? "正在核对并保存…" : "确认撤派"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {form.discardDialog}
    </Dialog>
  );
}
