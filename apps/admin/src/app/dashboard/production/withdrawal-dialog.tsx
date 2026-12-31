import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useResource } from "@/hooks/use-resource";
import { trimFormText } from "@/lib/service-text";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { focusDialogTitle } from "./dialog-focus";
import { type Plan, type ProductionTask, projectName, taskPath } from "./production";
import { useTaskForm } from "./task-dialog";
import { type WithdrawalReceipt, type WithdrawalView, withdrawalCheck, withdrawTask } from "./withdrawal";

type Props = {
  task: ProductionTask;
  plan?: Plan;
  stale: boolean;
  close: () => void;
  recheck: () => void;
  verified: (result: WithdrawalReceipt) => void;
};

export function WithdrawalDialog({ task, plan, stale, close, recheck, verified }: Props) {
  const { station, role, actorId, username } = useStation();
  const [reason, setReason] = useState("");
  const [confirmedNotStarted, setNotStarted] = useState(false);
  const [confirmedOfflineDrafts, setOfflineDrafts] = useState(false);
  const changed = stale || station.id !== task.stationId || role !== "operator";
  const { data, error, reload } = useResource<WithdrawalView>(
    role,
    changed ? null : `${taskPath(station.id)}/${encodeURIComponent(task.id)}/withdrawal`,
    JSON.stringify([actorId, username, task.version, task.taskRevision]),
  );
  const form = useTaskForm({
    dirty: !!reason || confirmedNotStarted || confirmedOfflineDrafts,
    label: "撤派核对",
    close,
    refresh: recheck,
    stale: changed,
  });
  const check = data && withdrawalCheck(task, data);
  const issue = plan ? check?.issue : "未能读取本站原方案，无法核对方案数量。";
  const current = data?.task;
  const sameId = current && current.stationId === station.id && current.id === task.id;
  const ready =
    !!check?.original &&
    !issue &&
    !form.blocked &&
    confirmedNotStarted &&
    confirmedOfflineDrafts &&
    !!trimFormText(reason) &&
    Array.from(reason).length <= 1000;

  function confirm() {
    if (!ready || !plan || !data) return;
    form.submit(
      (signal) =>
        withdrawTask(signal, role, task, plan, data, {
          reason,
          confirmedNotStarted,
          confirmedOfflineDrafts,
        }),
      verified,
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && form.requestClose()}>
      <DialogContent
        onOpenAutoFocus={focusDialogTitle}
        className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere] sm:max-w-lg"
        showCloseButton={!form.busy}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>核对单张生产工单撤派</DialogTitle>
          <DialogDescription>
            {station.name} · 项目部 {projectName(task)} · {task.title}
          </DialogDescription>
        </DialogHeader>
        <div className="bg-muted/60 space-y-1 rounded-lg p-3 text-sm tabular-nums">
          <p className="select-all">原工单号　{task.id}</p>
          <p>
            原方案　{task.planName} · {task.planVersion ? `V${task.planVersion}` : "版本未记录"}
          </p>
          <p>
            所选版本　V{task.version}
            {sameId && ` · 最新版本 V${current.version}`}
          </p>
          <p>下达来源　{check?.source ?? "尚未核实"}</p>
          {check?.original ? (
            <p>
              首派计划　{check.original.startDate} 至 {check.original.endDate}
            </p>
          ) : (
            <p>首派计划　尚未核实首版回执</p>
          )}
          {sameId && (
            <p>
              当前计划　{current.startDate} 至 {current.endDate}
            </p>
          )}
        </div>
        {!data && !changed && <Pending error={error} reload={reload} />}
        {data && issue && (
          <p role="status" className="text-sm">
            {issue}
          </p>
        )}
        {check?.original && !issue && (
          <fieldset disabled={form.blocked} className="min-w-0 space-y-3 text-sm">
            <p>确认后原号和调期记录只读留存，工单退出执行清单。系统不会自动重派或通知离线端。</p>
            <div className="grid gap-2">
              <Label htmlFor="production-withdraw-reason">撤派原因（必填，最多 1,000 字）</Label>
              <Textarea
                id="production-withdraw-reason"
                required
                maxLength={1000}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="accent-primary mt-0.5 size-4 shrink-0"
                checked={confirmedNotStarted}
                onChange={(event) => setNotStarted(event.target.checked)}
              />
              我已核实此单现场尚未开工
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="accent-primary mt-0.5 size-4 shrink-0"
                checked={confirmedOfflineDrafts}
                onChange={(event) => setOfflineDrafts(event.target.checked)}
              />
              我已协调离线端和原号草稿，不再按此单作业
            </label>
          </fieldset>
        )}
        {form.error}
        {form.reload && <p className="text-muted-foreground text-sm">重新加载后请按原号核对最新履历，勿重复提交。</p>}
        <DialogFooter>
          <Button variant="outline" disabled={form.busy} onClick={form.requestClose}>
            {form.reload ? "关闭并核对原号" : "取消"}
          </Button>
          <Button variant="destructive" disabled={!ready} onClick={confirm}>
            {form.busy ? "正在提交并核对…" : "确认撤派此单"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {form.discardDialog}
    </Dialog>
  );
}
