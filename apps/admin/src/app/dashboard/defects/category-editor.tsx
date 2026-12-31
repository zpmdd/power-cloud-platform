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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { type ManagedCategory, type RemovedCategory, saveCategory } from "./defects";
import { Choice } from "./fields";

export function CategoryEditor({
  item,
  trigger,
  initialType,
  toggle,
  types,
  categories,
  removedCategories = [],
  close,
  reload,
}: {
  item?: ManagedCategory;
  trigger?: HTMLButtonElement;
  initialType?: string;
  toggle: boolean;
  types: { id: string; name: string }[];
  categories: ManagedCategory[];
  removedCategories?: RemovedCategory[];
  close: () => void;
  reload: (saved?: ManagedCategory) => void;
}) {
  const { role, station, actorId } = useStation();
  const { execute, failure, busy } = useOperation();
  const [deviceType, setType] = useState(item?.deviceType ?? initialType ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [hours, setHours] = useState(item ? String(item.limitHours) : "");
  const [reason, setReason] = useState("");
  const enabled = toggle ? !item?.enabled : (item?.enabled ?? true);
  const toggleLabel = enabled ? "启用" : "停用";
  const editLabel = item ? "修改" : "新增";
  const operation = toggle ? toggleLabel : editLabel;
  const limitHours = Number(hours);
  const validHours = /^\d+$/.test(hours) && limitHours >= 1 && limitHours <= 8760;
  const duplicate =
    !!name.trim() &&
    [...categories, ...removedCategories].some(
      (other) =>
        other.id !== item?.id &&
        other.deviceType === deviceType &&
        other.name.toLowerCase() === name.trim().toLowerCase(),
    );
  const unchanged = item && item.name === name.trim() && item.limitHours === limitHours && item.enabled === enabled;
  const blocked = busy || Boolean(failure?.conflict);
  const canSave =
    role === "operator" &&
    deviceType &&
    name.trim() &&
    validHours &&
    !duplicate &&
    !unchanged &&
    (!item || reason.trim()) &&
    !blocked;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        className="wrap-anywhere sm:max-w-md"
        showCloseButton={!busy}
        onCloseAutoFocus={trigger ? (event) => restoreButtonFocus(trigger, event) : undefined}
      >
        <DialogHeader>
          <DialogTitle>{operation}缺陷类别</DialogTitle>
          <DialogDescription>{item ? `${item.deviceType} · V${item.version}` : "新增后在本站启用。"}</DialogDescription>
        </DialogHeader>
        <form
          id="defect-category"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave) return;
            void execute(
              (signal) =>
                saveCategory(
                  role,
                  station.id,
                  signal,
                  { name: name.trim(), limitHours, deviceType },
                  item ? { item, enabled, reason: reason.trim() } : undefined,
                  actorId,
                ),
              (saved) => {
                toast.success(`缺陷类别已${operation}`, {
                  description: `${saved.deviceType} · ${saved.name} · V${saved.version}`,
                });
                reload(saved);
              },
            );
          }}
        >
          {!item && (
            <div className="space-y-2">
              <Label htmlFor="category-device-type">设备类型</Label>
              <Choice
                id="category-device-type"
                label="设备类型"
                required
                value={deviceType}
                options={types}
                disabled={blocked}
                onChange={setType}
              />
            </div>
          )}
          {toggle && item ? (
            <div className="bg-muted/60 space-y-1.5 rounded-lg p-3 text-sm">
              <p className="font-medium [overflow-wrap:anywhere]">
                {item.name} · {item.limitHours} 小时
              </p>
              <p className="text-muted-foreground">
                {enabled
                  ? "启用后可再次选择此类别报缺。"
                  : "停用后不可用于新报缺。保留变更历史，已有工单沿用原名，仍可查询和处理。"}
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <Label htmlFor="category-name">类别名称</Label>
                <Input
                  id="category-name"
                  required
                  maxLength={80}
                  disabled={blocked}
                  value={name}
                  aria-invalid={duplicate}
                  aria-describedby={duplicate ? "category-name-error" : undefined}
                  placeholder="同一设备类型下名称唯一"
                  onChange={(event) => setName(event.target.value)}
                />
                {duplicate && (
                  <p id="category-name-error" className="text-destructive text-sm" role="alert">
                    此设备类型已有同名类别，请检查现行目录及移出记录。
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="category-hours">消缺时限（小时）</Label>
                <Input
                  id="category-hours"
                  required
                  inputMode="numeric"
                  disabled={blocked}
                  value={hours}
                  placeholder="1 至 8760 的整数"
                  aria-invalid={Boolean(hours) && !validHours}
                  aria-describedby={hours && !validHours ? "category-hours-error" : undefined}
                  onChange={(event) => setHours(event.target.value)}
                />
                {hours && !validHours && (
                  <p id="category-hours-error" className="text-destructive text-sm" role="alert">
                    请输入 1 至 8760 的整数。
                  </p>
                )}
              </div>
              {item && <p className="text-muted-foreground text-sm">历史工单保留原类别名称。</p>}
            </>
          )}
          {item && (
            <div className="space-y-2">
              <Label htmlFor="category-reason">变更原因（必填）</Label>
              <Textarea
                id="category-reason"
                required
                maxLength={1000}
                value={reason}
                disabled={blocked}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          )}
          <Failure failure={failure} onRefresh={() => reload()} />
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button
            type="submit"
            variant={toggle && !enabled ? "destructive" : "default"}
            disabled={!canSave}
            form="defect-category"
          >
            {busy ? "正在保存…" : `确认${operation}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
