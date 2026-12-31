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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { Timeline } from "./defect-timeline";
import { type Defect, detailPath, matchesWithdrawalTarget, type OrderDetail, withdrawDefect } from "./defects";
import { OriginalReport } from "./withdrawal-record";

export function WithdrawalDialog({
  target,
  trigger,
  stationName,
  close,
  refresh,
}: {
  target: Defect;
  trigger?: HTMLButtonElement;
  stationName: string;
  close: () => void;
  refresh: () => void;
}) {
  const { station, role, actorId } = useStation();
  const detail = useResource<OrderDetail>(role, detailPath(station.id, target.id), actorId);
  const item = detail.data;
  const current = item && target.stationId === station.id && matchesWithdrawalTarget(target, item);
  const [reason, setReason] = useState("");
  const why = trimFormText(reason);
  const { busy, failure, execute } = useOperation();
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    Boolean(reason),
    failure
      ? "结果未核实。离开将清除填写的原因并刷新清单，请按原单号核对履历，勿重复提交。"
      : "离开将清除尚未提交的撤回原因。",
  );
  useScopeChangeNotice(busy || reason ? "请先完成撤回确认或放弃当前输入。" : undefined, {
    month: true,
    navigation: true,
  });

  function cancel() {
    if (!busy) confirmDiscard(failure ? refresh : close);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className="sm:max-w-2xl"
        showCloseButton={!busy}
        onCloseAutoFocus={trigger ? (event) => restoreButtonFocus(trigger, event) : undefined}
      >
        <DialogHeader>
          <DialogTitle>撤回误报</DialogTitle>
          <DialogDescription className="wrap-anywhere whitespace-pre-wrap">
            {stationName} · #{target.id} · V{target.version}
          </DialogDescription>
        </DialogHeader>
        {!item && <Pending {...detail} />}
        {item && !current && <Pending error="原单已变更，请刷新清单后重新选择。" reload={refresh} />}
        {item && current && (
          <>
            <p className="bg-muted rounded-md p-3 text-sm">
              撤回后退出待办和有效缺陷统计，不能再处理。原单及全部履历保留在“已撤回原单”。
            </p>
            <OriginalReport item={item} />
            <details className="space-y-3 text-sm">
              <summary className="cursor-pointer">首报及订正履历（{item.history.length}） · 东八区</summary>
              <Timeline defectId={item.id} history={item.history} />
            </details>
            <div className="space-y-2">
              <Label htmlFor="withdraw-reason">撤回原因（必填）</Label>
              <Textarea
                id="withdraw-reason"
                maxLength={1000}
                required
                value={reason}
                disabled={busy || !!failure}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {failure && (
              <p role="alert" className="text-destructive text-sm">
                {failure.conflict ? failure.message : "未能核对撤回结果。"}{" "}
                请关闭并刷新清单，按原单号核对履历，勿重复提交。
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
                {failure ? "关闭并刷新清单" : "取消"}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={!why || busy || !!failure}
                onClick={() => {
                  if (!why || busy || failure) return;
                  void execute(
                    (signal) => withdrawDefect(role, item, signal, why, actorId),
                    (saved) => {
                      refresh();
                      toast.success("误报已撤回", {
                        description: `#${saved.id} · V${saved.version} · 原单及履历已保留`,
                      });
                    },
                  );
                }}
              >
                {busy ? "正在核对…" : "确认撤回误报"}
              </Button>
            </DialogFooter>
          </>
        )}
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
