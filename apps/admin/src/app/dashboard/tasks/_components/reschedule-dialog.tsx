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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { timestamp } from "@/lib/power";

import { restoreButtonFocus } from "../../_components/return-focus";
import { useStation } from "../../_components/scope";
import { focusDialogTitle } from "../../production/dialog-focus";
import { useTaskForm } from "../../production/task-dialog";
import { samePeriod } from "./plan-period";
import { type AdjustableTask, adjustPlan, type PlanChange, planChangeProblem } from "./task-action";
import { taskYear } from "./work-task";

type Props = {
  task: AdjustableTask;
  trigger: HTMLButtonElement;
  stale: boolean;
  close: () => void;
  refresh: () => void;
};

export function PlanDateLine({ label, start, end }: { label: string; start?: string; end?: string }) {
  return (
    <span className="flex flex-wrap gap-x-1 whitespace-nowrap">
      <span>
        {label} {start ?? "未记录"}
      </span>
      {start && end && start !== end && <span>至 {end}</span>}
    </span>
  );
}

export function PlanChangeFields({
  task,
  value,
  change,
}: {
  task: AdjustableTask;
  value: PlanChange;
  change: (next: PlanChange) => void;
}) {
  const year = taskYear(task);
  const end = value.plannedEndDate || value.plannedDate;
  return (
    <>
      <div className="bg-muted/60 space-y-1 rounded-lg p-3 text-sm wrap-anywhere tabular-nums">
        <p className="font-medium text-balance">
          {task.title} · 方案 <span className="break-all">{task.planId}</span> V{task.planVersion}
        </p>
        <p className="flex flex-wrap gap-x-3">
          <span>{task.workPlan}</span>
          <span>{task.cycle}</span>
          <span className="whitespace-nowrap">巡检次数 {task.occurrence ?? "未记录"}</span>
        </p>
        <p className="flex flex-wrap gap-x-3 whitespace-nowrap">
          <span>派单日 {timestamp(task.history[0].at).slice(0, 10)}</span>
          <span>业务年度 {task.workYear ?? "未记录"}</span>
        </p>
        <PlanDateLine label="原计划" start={task.plannedDate} end={task.plannedEndDate} />
        {value.plannedDate && !samePeriod(task, { plannedDate: value.plannedDate, plannedEndDate: end }) && (
          <p className="font-medium text-(--series-primary)">
            <PlanDateLine label="新计划" start={value.plannedDate} end={end} />
          </p>
        )}
      </div>
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <label htmlFor="inspection-plan-start" className="grid min-w-0 gap-1">
          新开始日期
          <Input
            id="inspection-plan-start"
            type="date"
            required
            min={`${year}-01-01`}
            max={`${year}-12-31`}
            value={value.plannedDate}
            onChange={(e) => change({ ...value, plannedDate: e.target.value })}
          />
        </label>
        <label htmlFor="inspection-plan-end" className="grid min-w-0 gap-1">
          新结束日期（同日可留空）
          <Input
            id="inspection-plan-end"
            type="date"
            min={value.plannedDate}
            value={value.plannedEndDate}
            onChange={(e) => change({ ...value, plannedEndDate: e.target.value })}
          />
        </label>
      </div>
      <p>
        开始日限{task.workYear ? "业务年度" : "原计划开始年"} {year} 年，结束日可跨年。原单号、派单日和巡检项目不变。
      </p>
      <label htmlFor="inspection-plan-reason" className="grid gap-1">
        调整原因（必填，最多 1000 字）
        <Textarea
          id="inspection-plan-reason"
          required
          rows={3}
          value={value.reason}
          onChange={(e) => change({ ...value, reason: e.target.value })}
        />
      </label>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          required
          checked={value.confirmedNotStarted}
          className="mt-1"
          onChange={(e) => change({ ...value, confirmedNotStarted: e.target.checked })}
        />
        我已核实本单尚未开工。
      </label>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          required
          checked={value.confirmedOfflineDrafts}
          className="mt-1"
          onChange={(e) => change({ ...value, confirmedOfflineDrafts: e.target.checked })}
        />
        我已与执行人员协调本单的离线草稿。
      </label>
      <p>此确认不代表终端已回执。旧稿保留在原版本，不自动带入新计划。</p>
    </>
  );
}

export function RescheduleDialog({ task, trigger, stale, close, refresh }: Props) {
  const { station, role } = useStation();
  const [change, setChange] = useState<PlanChange>({
    plannedDate: task.plannedDate,
    plannedEndDate: task.plannedEndDate ?? "",
    reason: "",
    confirmedNotStarted: false,
    confirmedOfflineDrafts: false,
  });
  const dirty =
    change.plannedDate !== task.plannedDate ||
    change.plannedEndDate !== (task.plannedEndDate ?? "") ||
    !!change.reason ||
    change.confirmedNotStarted ||
    change.confirmedOfflineDrafts;
  const form = useTaskForm({
    dirty,
    label: "巡检计划调整",
    close,
    refresh,
    stale: stale || role !== "operator" || station.id !== task.stationId,
  });
  const issue = planChangeProblem(task, change);
  return (
    <Dialog open onOpenChange={(open) => !open && form.requestClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        showCloseButton={!form.busy}
        onOpenAutoFocus={focusDialogTitle}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>调整巡检计划日期</DialogTitle>
          <DialogDescription className="flex flex-wrap gap-x-3 wrap-anywhere">
            <span>{station.name}</span>
            <span className="whitespace-nowrap">任务 V{task.version} · 待填报</span>
            <span className="text-balance break-all">#{task.id}</span>
          </DialogDescription>
        </DialogHeader>
        <form
          id="inspection-reschedule"
          onSubmit={(event) => {
            event.preventDefault();
            if (issue || form.blocked) return;
            form.submit(
              (signal) => adjustPlan(signal, role, station.id, task, change),
              (next) => {
                toast.success(`巡检任务 #${next.id} 已更新至 V${next.version}，按当前条件刷新。`);
                refresh();
              },
            );
          }}
        >
          <fieldset disabled={form.blocked} className="min-w-0 space-y-3 text-sm">
            <PlanChangeFields task={task} value={change} change={setChange} />
          </fieldset>
          {issue && !form.reload && (dirty || task.plannedDate.slice(0, 4) !== taskYear(task)) && (
            <p role="status" className="text-muted-foreground mt-3 text-sm">
              {issue}
            </p>
          )}
          {form.error}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={form.busy} onClick={form.requestClose}>
            {form.reload ? "关闭并刷新" : "取消"}
          </Button>
          <Button type="submit" form="inspection-reschedule" disabled={form.blocked || !!issue}>
            {form.busy ? "正在核对并保存…" : "确认调整"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {form.discardDialog}
    </Dialog>
  );
}
