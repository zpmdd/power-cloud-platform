import { useState } from "react";

import { CheckCircle2 } from "lucide-react";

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
import { useOperation } from "@/hooks/use-resource";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import {
  type ApprovalBatch,
  type BatchAction,
  batchEnabled,
  canIssue,
  reviewApprovalBatch,
  validBatchNote,
} from "./approval-batch";
import { focusDialogTitle } from "./dialog-focus";
import { type ApprovalRequest, displayApprovalNote } from "./preapproval";
import { availablePlans, type Production } from "./production";
import { PlanItems } from "./request-dialog";

export function ApprovalBatchResult({ receipt }: { receipt: ApprovalBatch }) {
  const approved = receipt.action === "approve";
  return (
    <details className="bg-muted/30 mb-3 rounded-lg border px-4 py-3 text-sm [overflow-wrap:anywhere]">
      <summary className="cursor-pointer font-medium">
        <CheckCircle2 className="mr-2 inline size-4 text-(--series-secondary)" />
        {approved ? "已通过并下达" : "已退回"} {receipt.requests.length} 条申请
        <span className="text-muted-foreground ml-2 text-xs font-normal">本批回执 · 查看完整编号</span>
      </summary>
      <div className="text-muted-foreground mt-2 space-y-1 text-xs">
        <p>批次号　{receipt.requestId} · 以下为办理时的结果，最新状态见申请列表。</p>
        {receipt.note && <p className="whitespace-pre-wrap">统一意见　{displayApprovalNote(receipt.note)}</p>}
        {receipt.requests.map((row, i) => (
          <p key={row.id}>
            {i + 1}. 申请 #{row.id} · V{row.version}
            {row.taskId && ` → 工单 #${row.taskId}`}
          </p>
        ))}
      </div>
    </details>
  );
}

type Props = {
  production: Production;
  requests: ApprovalRequest[];
  action: BatchAction;
  saved: (receipt: ApprovalBatch) => void;
  close: () => void;
  refresh: () => void;
};

export function ApprovalBatchDialog({ production, requests, action, saved, close, refresh }: Props) {
  const { station, role } = useStation();
  const { busy, execute, failure } = useOperation();
  const [note, setNote] = useState("");
  const [attempt, setAttempt] = useState<ApprovalBatch | undefined>(undefined);
  const [issue, setIssue] = useState<{ kind: "rejected" | "conflict" | "unknown"; message: string } | undefined>(
    undefined,
  );
  const uncertain = issue?.kind === "unknown" || !!failure;
  const locked = uncertain || issue?.kind === "conflict";
  const returning = action === "return";
  const candidates = availablePlans(production);
  const dirty = busy || !!note || locked;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    uncertain
      ? "结果尚未核实。关闭会清除本批次的核对入口和意见，请先核对原回执，避免重复办理。"
      : "继续操作会放弃本次批量预审意见，刷新后需要重新勾选申请。",
  );
  useScopeChangeNotice(dirty ? "请先核对批量预审结果或放弃本次办理。" : undefined, { month: true, navigation: true });

  const valid = validBatchNote(action, note);
  const length = Array.from(note).length;
  const verb = returning ? "退回" : "通过并下达";
  function cancel() {
    if (!busy) confirmDiscard(locked ? refresh : close);
  }

  function run(mode: "submit" | "check") {
    if (busy || !batchEnabled(production, station.id, role)) return;
    if (mode === "submit" && (locked || !valid)) return;
    if (mode === "check" && (!uncertain || !attempt)) return;
    void execute(
      (signal) => {
        // 只有取得提交锁的这一次点击可以生成和保存批次号。
        const source =
          mode === "submit"
            ? { requestId: crypto.randomUUID(), stationId: station.id, action, note, requests }
            : attempt;
        if (!source) throw new Error("未找到原批次。");
        setAttempt(source);
        return reviewApprovalBatch(signal, role, production, source, mode);
      },
      (result) => {
        if (result.kind === "saved") saved(result.receipt);
        else setIssue(result);
      },
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !locked) cancel();
      }}
    >
      <DialogContent
        onOpenAutoFocus={focusDialogTitle}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        showCloseButton={!busy && !locked}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>
            执行前预审 · 批量{verb} · {requests.length} 条
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {station.name} · {station.id} · 任一申请失败，整批不生效。
            {returning ? "退回后由运行员修改重送，不生成工单。" : "通过后每条申请各生成一张待执行工单。"}
          </DialogDescription>
        </DialogHeader>
        <ol aria-label="待核对的预审申请" className="min-w-0 divide-y">
          {requests.map((row, i) => (
            <li key={row.id} className="space-y-2 py-3 text-sm wrap-anywhere first:pt-0 last:pb-0">
              <p className="font-medium">
                第 {i + 1} 项　申请 #{row.id} · V{row.version}
              </p>
              <PlanItems plan={row} />
              <p className="whitespace-pre-wrap">送审说明　{displayApprovalNote(row.note)}</p>
              {!canIssue(row, candidates) && (
                <p className="text-destructive text-sm">送审方案已变更或不可新派，请退回后核对可用方案。</p>
              )}
            </li>
          ))}
        </ol>
        <div className="min-w-0 space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <Label htmlFor="approval-batch-note">{returning ? "统一退回原因（必填）" : "统一预审意见（选填）"}</Label>
            <span className="text-muted-foreground text-xs tabular-nums">{length} / 1000 字</span>
          </div>
          <Textarea
            id="approval-batch-note"
            required={returning}
            value={note}
            aria-invalid={length > 1000}
            readOnly={busy || locked}
            onChange={(event) => {
              if (!busy && !locked) {
                setNote(event.target.value);
                setIssue(undefined);
              }
            }}
          />
          {length > 1000 && (
            <p role="alert" className="text-destructive text-sm">
              意见最多 1000 字，请缩短后再确认。
            </p>
          )}
          {busy && (
            <p role="status" className="text-muted-foreground text-sm">
              正在逐项核对，请稍候…
            </p>
          )}
          {(issue ?? failure) && (
            <div role="alert" className="space-y-1 text-sm [overflow-wrap:anywhere]">
              <p className="text-destructive">{issue?.message ?? failure?.message}</p>
              {locked && attempt && <p>批次号　{attempt.requestId}</p>}
              {uncertain && <p>预审结果尚未核实。请按原批次号只读核对，不要重复提交。</p>}
              {issue?.kind === "conflict" && <p>请先核对上方原申请和意见，刷新后按最新版本重新选择。</p>}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={cancel}>
            {locked ? "关闭并刷新" : "取消"}
          </Button>
          {uncertain && (
            <Button disabled={busy} onClick={() => run("check")}>
              只读核对回执
            </Button>
          )}
          {!locked && (
            <Button disabled={busy || !valid} onClick={() => run("submit")}>
              确认{verb}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
