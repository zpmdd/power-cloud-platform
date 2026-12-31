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
import { useOperation } from "@/hooks/use-resource";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import type { useDialogSteps } from "./dialog-focus";
import { type Submission, type SubmitAction, sendWithPlan } from "./new-plan-approval";
import type { ApprovalRequest } from "./preapproval";
import { instruction } from "./production";

export const approvalHint = "方案保存后可复用，退回仍保留。预审通过后生成 1 张工单。";

export function NewPlanConfirmation({
  input,
  dialogSteps,
  edit,
  refresh,
  saved,
}: {
  input: Submission;
  dialogSteps: ReturnType<typeof useDialogSteps>;
  edit: (message?: string) => void;
  refresh: () => void;
  saved: (request: ApprovalRequest) => void;
}) {
  const { role, station } = useStation();
  const { busy, execute, failure } = useOperation();
  const [uncertain, setUncertain] = useState<string | null>(null);
  const message = failure?.message ?? uncertain;
  const pending = message !== null;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    pending,
    "结果尚未核实。关闭会清除输入和原申请的重试入口，请先核对本站预审记录，避免重复送审。",
  );
  useScopeChangeNotice(busy || pending ? "请先核对新建方案和预审申请的结果。" : undefined, {
    month: true,
    navigation: true,
  });

  function send(action: SubmitAction) {
    if (busy || role !== "operator" || (pending ? action === "submit" : action !== "submit")) return;
    void execute(
      (signal) => sendWithPlan(signal, role, station.id, input, action),
      (result) => {
        if (result.kind === "saved") saved(result.request);
        else if (result.kind === "rejected") edit(result.message);
        else setUncertain(result.message);
      },
    );
  }

  const { plan } = input;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && !pending) edit();
      }}
    >
      <DialogContent
        {...dialogSteps}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        showCloseButton={!busy && !pending}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>{pending ? "核对原申请" : "确认新建方案并送审"}</DialogTitle>
          <DialogDescription>{approvalHint}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm [overflow-wrap:anywhere]">
          <div className="bg-muted/60 space-y-1 rounded-lg p-3">
            <p className="font-medium">
              {station.name} · {station.id} · {input.project}
            </p>
            <p className="tabular-nums">
              首单计划　{input.startDate} 至 {input.endDate}
            </p>
            <p className="whitespace-pre-wrap">申请说明　{input.note}</p>
          </div>
          <div className="space-y-1">
            <p className="font-medium">方案　{plan.name}</p>
            <p>
              任务　{plan.title} · {plan.category} · {plan.cycle}
            </p>
            {plan.description && <p className="whitespace-pre-wrap">方案说明　{plan.description}</p>}
            <p>允许开始　{plan.months.length === 12 ? "全年" : `${plan.months.join("、")} 月`}</p>
          </div>
          <ol className="divide-y border-t">
            {plan.items.map((item, index) => (
              <li className="flex flex-wrap justify-between gap-x-3 py-2" key={item.id}>
                <span>
                  {index + 1}. {item.label}
                </span>
                <span className="text-muted-foreground">{instruction(item)}</span>
              </li>
            ))}
          </ol>
          {pending && (
            <div role="alert" className="space-y-1">
              <p className="text-destructive">{message}</p>
              <p>尚未确认送审结果。可先只读核对，重试将沿用原请求号和原内容，请勿另建申请。</p>
            </div>
          )}
          {busy && <p role="status">正在核对申请，请稍候…</p>}
        </div>
        <DialogFooter>
          {pending ? (
            <>
              <Button variant="ghost" className="sm:mr-auto" disabled={busy} onClick={() => confirmDiscard(refresh)}>
                关闭并刷新
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => send("retry")}>
                重试原申请
              </Button>
              <Button disabled={busy} onClick={() => send("check")}>
                只读核对原申请
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={busy} onClick={() => edit()}>
                返回修改
              </Button>
              <Button disabled={busy} onClick={() => send("submit")}>
                确认保存并送审
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
