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
import { Failure, Pending } from "../_components/state";
import { CorrectionValues } from "./defect-timeline";
import { correctDefect, type Defect, detailPath, type OrderDetail } from "./defects";

export function CorrectionDialog({
  target,
  trigger,
  close,
  refresh,
}: {
  target: Defect;
  trigger?: HTMLButtonElement;
  close: () => void;
  refresh: () => void;
}) {
  const { station, role, actorId } = useStation();
  const detail = useResource<OrderDetail>(role, detailPath(station.id, target.id), actorId);
  const item = detail.data;
  const current =
    item &&
    item.stationId === station.id &&
    item.stationId === target.stationId &&
    item.id === target.id &&
    item.version === target.version &&
    item.description === target.description &&
    item.location === target.location &&
    item.status === "reported" &&
    !item.imageryId &&
    !item.startedAt &&
    Array.isArray(item.history) &&
    item.history.length === item.version &&
    item.history.every((step, index) => step.action === (index ? "correct" : "report"));
  const [description, setDescription] = useState(target.description);
  const originalLocation = target.location || "";
  const [location, setLocation] = useState(originalLocation);
  const [reason, setReason] = useState("");
  const after = { description: trimFormText(description), location: trimFormText(location) };
  const why = trimFormText(reason);
  const changes = [
    after.description !== target.description && "缺陷描述",
    after.location !== originalLocation && "缺陷位置",
  ].filter(Boolean);
  const dirty = description !== target.description || location !== originalLocation || Boolean(reason);
  const { busy, failure, execute } = useOperation();
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "离开后将清除本次尚未保存的订正内容。");
  useScopeChangeNotice(busy || dirty ? "请先完成订正或放弃本次修改。" : undefined, { month: true, navigation: true });
  const locked = busy || failure?.conflict;
  const canSave = current && role === "operator" && !locked && changes.length > 0 && after.description && why;

  function cancel() {
    if (!busy) confirmDiscard(close);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className="sm:max-w-xl"
        showCloseButton={!busy}
        onCloseAutoFocus={trigger ? (event) => restoreButtonFocus(trigger, event) : undefined}
      >
        <DialogHeader>
          <DialogTitle>修改缺陷原单</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {target.deviceName} · #{target.id} · V{target.version}
          </DialogDescription>
        </DialogHeader>
        {!item && <Pending {...detail} />}
        {item && !current && <Pending error="原单已变更，请刷新清单后重新选择。" reload={refresh} />}
        {item && current && (
          <>
            <form
              id="correct-defect"
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!canSave) return;
                void execute(
                  (signal) => correctDefect(role, item, signal, after, why, actorId),
                  (saved) => {
                    refresh();
                    toast.success("订正已保存", { description: `#${saved.id} · V${saved.version} · 待消缺` });
                  },
                );
              }}
            >
              <p className="text-muted-foreground text-sm">订正将记入原单履历。</p>
              <fieldset className="min-w-0 space-y-4" disabled={locked}>
                <div className="space-y-2">
                  <Label htmlFor="correct-description">缺陷描述（必填）</Label>
                  <Textarea
                    id="correct-description"
                    required
                    maxLength={1000}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="correct-location">缺陷位置（选填）</Label>
                  <Textarea
                    id="correct-location"
                    maxLength={1000}
                    value={location}
                    onChange={(event) => setLocation(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="correct-reason">订正原因（必填）</Label>
                  <Textarea
                    id="correct-reason"
                    required
                    maxLength={1000}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </div>
              </fieldset>
              {changes.length > 0 && (
                <section>
                  <p className="font-medium" role="status">
                    本次修改 · {changes.join("、")}
                  </p>
                  <CorrectionValues before={item} after={after} />
                </section>
              )}
              <Failure failure={failure} onRefresh={() => confirmDiscard(refresh)} />
            </form>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
                取消
              </Button>
              <Button type="submit" form="correct-defect" disabled={!canSave}>
                {busy ? "正在保存…" : "确认保存订正"}
              </Button>
            </DialogFooter>
          </>
        )}
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
