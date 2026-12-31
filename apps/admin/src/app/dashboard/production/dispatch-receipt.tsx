import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage, jsonRequest } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { sameItems } from "./approval-history";
import { focusDialogTitle } from "./dialog-focus";
import { sameDates } from "./dispatch-dates";
import { requestDates } from "./preapproval";
import {
  hasTaskHistory,
  type ProductionTask,
  productionStatus,
  productionStatusNames,
  projectName,
  taskPath,
  validSchedule,
} from "./production";

type Progress = { task: ProductionTask; error?: never } | { task?: never; error: string };

// 回执冻结在 V1。当前版本只按原号核对，计划取第一次调期前的值。
export function receiptProgress(original: ProductionTask, current: ProductionTask | null): Progress {
  const mismatch = { error: "当前工单与首次回执未能核对，请刷新，勿重复下达。" };
  if (
    !current ||
    current.id !== original.id ||
    current.stationId !== original.stationId ||
    current.planId !== original.planId ||
    current.planVersion !== original.planVersion ||
    current.workTaskId !== original.workTaskId ||
    current.approvalRequestId !== original.approvalRequestId ||
    current.project !== original.project ||
    current.planName !== original.planName ||
    current.title !== original.title ||
    current.description !== original.description ||
    current.category !== original.category ||
    current.cycle !== original.cycle ||
    current.workYear !== original.workYear ||
    current.dispatchRemark !== original.dispatchRemark ||
    original.version !== 1 ||
    !hasTaskHistory(original) ||
    !validSchedule(original)
  )
    return mismatch;
  const status = productionStatus(current);
  if (status === "withdrawalUnverified") return { error: productionStatusNames[status] };
  if (!hasTaskHistory(current) || !sameItems(current.items, original.items)) return mismatch;
  const first = current.history[0];
  const dates = current.history.find((event) => event.action === "reschedule")?.before ?? current;
  if (
    first.at !== original.history[0].at ||
    first.role !== original.history[0].role ||
    first.note !== original.history[0].note ||
    !sameDates(original, dates)
  )
    return mismatch;
  return { task: current };
}

export function useReceiptProgress(originals: ProductionTask[], listVersion?: string) {
  const { station, role, actorId, username } = useStation();
  const [revision, setRevision] = useState(0);
  const stationId = station.id;
  const key = useMemo(
    () => ({ stationId, role, actorId, username, originals, revision, listVersion }),
    [stationId, role, actorId, username, originals, revision, listVersion],
  );
  const [result, setResult] = useState<{ key: typeof key; rows: Progress[] } | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read(original: ProductionTask): Promise<Progress> {
      if (
        original.stationId !== key.stationId ||
        typeof original.id !== "string" ||
        !original.id.trim() ||
        original.id.startsWith("preview-") ||
        original.version !== 1
      )
        return { error: "本站首次回执待核。" };
      try {
        const path = `${taskPath(key.stationId)}/${encodeURIComponent(original.id)}`;
        return receiptProgress(original, await jsonRequest<ProductionTask>(key.role, path, signal));
      } catch (error) {
        return { error: errorMessage(error) };
      }
    }
    void Promise.all(key.originals.map(read)).then((rows) => {
      if (!signal.aborted) setResult({ key, rows });
    });
    return () => controller.abort();
  }, [key]);
  const rows = result?.key === key ? result.rows : undefined;
  return { rows, pending: !rows || rows.some((row) => !row.task), reload: () => setRevision((value) => value + 1) };
}

export function ReceiptLine({ original, progress }: { original: ProductionTask; progress?: Progress }) {
  const task = progress?.task;
  return (
    <div className="space-y-1 text-sm wrap-anywhere tabular-nums">
      <p className="text-muted-foreground">
        工单编号　{original.id} · 项目部 {projectName(original)}
      </p>
      <p>
        首次回执 V{original.version} · 原计划 {requestDates(original)}
      </p>
      {task ? (
        <p className="font-medium">
          当前 V{task.version} · {productionStatusNames[productionStatus(task)]} ·{" "}
          {task.withdrawn ? "撤派前计划" : "当前计划"} {requestDates(task)}
        </p>
      ) : (
        <p className={progress ? "text-destructive" : "text-muted-foreground"}>
          {progress?.error ?? "正在按原号核对当前进度…"}
        </p>
      )}
    </div>
  );
}

export function DispatchReceipt({ tasks, done }: { tasks: ProductionTask[]; done: () => void }) {
  const { station } = useStation();
  const { rows, pending, reload } = useReceiptProgress(tasks);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    pending,
    "尚未核对全部进度。关闭前请记下原工单号，可在方案任务内容中回查，勿重复下达。",
  );
  useScopeChangeNotice(pending ? "请先核对最新进度或关闭本次回执。" : undefined, {
    month: true,
    navigation: true,
  });
  return (
    <Dialog open onOpenChange={(open) => !open && confirmDiscard(done)}>
      <DialogContent onOpenAutoFocus={focusDialogTitle} className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle tabIndex={-1}>生产任务下达回执 · {tasks.length} 条</DialogTitle>
          <DialogDescription>{station.name} · 首次计划保留原值，已核撤派的工单仅供回查。</DialogDescription>
        </DialogHeader>
        <ol className="min-w-0 divide-y">
          {tasks.map((task, index) => (
            <li key={task.id} className="space-y-1 py-3 wrap-anywhere first:pt-0 last:pb-0">
              <p className="font-medium">
                {index + 1}. {task.title}
              </p>
              <ReceiptLine original={task} progress={rows?.[index]} />
            </li>
          ))}
        </ol>
        <DialogFooter>
          <Button variant="outline" disabled={!rows} onClick={reload}>
            刷新工单
          </Button>
          <Button onClick={() => confirmDiscard(done)}>查看任务执行</Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
