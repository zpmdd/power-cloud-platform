import { useRef, useState } from "react";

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
import type { Station } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import {
  type CategoryRemovalResult,
  categoryRemovalRequest,
  categoryStatus,
  type ManagedCategory,
  removeCategory,
} from "./defects";

export function RemovalSummary({ station, item }: { station: Pick<Station, "id" | "name">; item: ManagedCategory }) {
  return (
    <div className="bg-muted space-y-1 rounded-md p-3 text-sm wrap-anywhere whitespace-pre-wrap">
      <p>
        电站　{station.name}（{station.id}）
      </p>
      <p>类别编号　{item.id}</p>
      <p>类别名称　{item.name}</p>
      <p>设备类型　{item.deviceType}</p>
      <p>消缺时限　{item.limitHours} 小时</p>
      <p>
        当前状态　{categoryStatus(item)} · V{item.version}
      </p>
    </div>
  );
}

export function CategoryRemoval({
  item,
  trigger,
  close,
  reload,
}: {
  item: ManagedCategory;
  trigger?: HTMLButtonElement;
  close: () => void;
  reload: (result?: CategoryRemovalResult) => void;
}) {
  const { station, role, actorId } = useStation();
  const heading = useRef<HTMLHeadingElement>(null);
  const [source] = useState(station);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const { busy, failure, execute } = useOperation();
  const blocked = busy || !!failure || role !== "operator" || source.id !== station.id;
  const request = categoryRemovalRequest(source.id, item, confirmed, reason);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    !!reason || confirmed,
    failure ? "离开后将刷新目录，请按原编号核对记录，勿重复提交。" : "离开将清除移出原因和确认选择。",
  );
  useScopeChangeNotice("请先完成或取消本次移出确认。", { month: true, navigation: true });
  function cancel() {
    if (!busy) confirmDiscard(failure ? () => reload() : close);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className="sm:max-w-lg"
        showCloseButton={!busy}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          heading.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={trigger ? (event) => restoreButtonFocus(trigger, event) : undefined}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            移出缺陷类别
          </DialogTitle>
          <DialogDescription>
            新报缺将无法选用此类别，原工单办理及统计不受影响。历版与工单保留在“已移出”。
          </DialogDescription>
        </DialogHeader>
        <RemovalSummary station={source} item={item} />
        <div className="space-y-2">
          <Label htmlFor="category-removal-reason">移出原因（必填，最多 1000 字）</Label>
          <Textarea
            id="category-removal-reason"
            value={reason}
            required
            maxLength={1000}
            disabled={blocked}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <Label className="items-start leading-relaxed">
          <input
            type="checkbox"
            className="accent-primary mt-1 size-4 shrink-0"
            checked={confirmed}
            disabled={blocked}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          已核对类别和版本，确认移出后不可恢复，原编号不再复用。
        </Label>
        {failure && (
          <p role="alert" className="text-destructive text-sm">
            {failure.conflict ? failure.message : "未能核对移出结果。"} 请关闭并刷新目录，按原编号核对记录，勿重复提交。
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
            {failure ? "关闭并刷新目录" : "取消"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={blocked || !request}
            onClick={() => {
              if (blocked || !request) return;
              void execute((signal) => removeCategory(role, request, signal, actorId), reload);
            }}
          >
            {busy ? "正在核对…" : "确认移出目录"}
          </Button>
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
