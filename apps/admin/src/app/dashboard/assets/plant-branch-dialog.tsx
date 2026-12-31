import { useId, useState } from "react";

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
import { useOperation, useResource } from "@/hooks/use-resource";
import { roles, timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { classText, trimClassText } from "./class-catalog";
import { type BranchName, branchNamesPath, matchesBranchHistory, saveBranchName } from "./plant-branch-names";
import type { PlantNode } from "./plant-nodes";

export type BranchSelection = { row: BranchName; path: string; trigger: HTMLButtonElement };

export function BranchNameDialog({
  selection: { row, path, trigger },
  nodes,
  close,
  saved,
}: {
  selection: BranchSelection;
  nodes: PlantNode[];
  close: (reload: boolean) => void;
  saved: (rows: BranchName[]) => void;
}) {
  const { station, role } = useStation();
  const editable = role === "operator";
  const { data: versions, error, reload } = useResource<BranchName[]>(role, branchNamesPath(station.id, row.path));
  const verified = versions !== undefined && matchesBranchHistory(versions, row);
  const id = useId();
  const reasonId = useId();
  const [name, setName] = useState(row.displayName);
  const [reason, setReason] = useState("");
  const [confirmed, confirm] = useState(false);
  const { busy, failure, execute } = useOperation();
  const dirty = name !== row.displayName || reason !== "";
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    failure
      ? "关闭会清除本次输入并重读显示名。已写入的记录不会撤销，请先核对历次记录。"
      : "将清除尚未保存的显示名和原因。",
  );
  const notice = dirty ? "请先完成或取消分支显示名编辑。" : undefined;
  useScopeChangeNotice(busy ? "正在保存并核对分支显示名。" : notice, { navigation: true });
  const label = trimClassText(name);
  const why = trimClassText(reason);
  const changed = label !== row.displayName;
  const valid = changed && classText(label, 40) && classText(why, 200);
  const disabled = busy || !!failure || !verified || !editable || station.id !== row.stationId;

  function dismiss() {
    if (!busy) confirmDiscard(() => close(!!failure || (versions !== undefined && !verified)));
  }

  function submit() {
    if (disabled || !valid || !confirmed) return;
    void execute(
      (signal) => saveBranchName(role, nodes, row, label, why, signal),
      (rows) => {
        saved(rows);
        toast.success(`已核对分支显示名 · V${row.version + 1}`);
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <DialogContent
        showCloseButton={!busy}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>
            {editable ? "编辑分支显示名" : "分支显示名"} · V{row.version}
          </DialogTitle>
          <DialogDescription>
            {station.name}
            {editable && " · 原路径、归属和线路档案不变。"}
          </DialogDescription>
        </DialogHeader>
        <div className="bg-muted/50 space-y-1 rounded-lg p-3 whitespace-pre-wrap">
          <p>原路径 · {path}</p>
          <p>原名称 · {row.originalName}</p>
          <p>当前显示名 · {row.displayName}</p>
        </div>
        {editable && (
          <fieldset disabled={disabled} className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor={id}>新显示名</Label>
              <Input
                id={id}
                value={name}
                autoComplete="off"
                placeholder="必填，最多 40 字"
                onChange={(event) => {
                  setName(event.target.value);
                  confirm(false);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={reasonId}>变更原因</Label>
              <Textarea
                id={reasonId}
                value={reason}
                placeholder="必填，最多 200 字"
                onChange={(event) => {
                  setReason(event.target.value);
                  confirm(false);
                }}
              />
            </div>
            {dirty && !valid && (
              <p role="status" className="text-muted-foreground text-(length:--work-note)">
                请填写不同的显示名（1 至 40 字）和原因（1 至 200 字），不含换行或控制字符。
              </p>
            )}
            {valid && (
              <div className="space-y-2 rounded-lg border p-3 whitespace-pre-wrap">
                <p>
                  V{row.version} · {row.displayName} → {label}
                </p>
                <p>原因 · {why}</p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(event) => confirm(event.currentTarget.checked)}
                  />
                  已核对本站原路径和版本，仅更改本行显示名
                </label>
              </div>
            )}
          </fieldset>
        )}
        <Failure failure={failure} />
        {failure && <p>尚未核清结果，请勿重复提交。关闭后重读显示名，再查看原路径历次记录。</p>}
        <section className="space-y-2">
          <h3 className="font-medium">历次显示名</h3>
          {versions === undefined && <Pending error={error} reload={reload} />}
          {versions !== undefined && !verified && (
            <p role="alert">历次记录与本站原路径或当前版本未能核对，请关闭后重读。</p>
          )}
          {verified && !versions.length && <p className="text-muted-foreground">暂无变更记录。</p>}
          {verified && versions.length > 0 && (
            <ol className="space-y-2">
              {versions.map((item) => (
                <li key={item.version} className="space-y-1 border-t pt-2 whitespace-pre-wrap">
                  <p>
                    V{item.version} · {item.previousDisplayName} → {item.displayName}
                  </p>
                  <p>原因 · {item.reason}</p>
                  <p className="text-muted-foreground text-(length:--work-note)">
                    {item.at && timestamp(item.at)} · {item.role && roles[item.role].name}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>
            {editable ? "取消" : "关闭"}
          </Button>
          {editable && (
            <Button type="button" disabled={disabled || !valid || !confirmed} onClick={submit}>
              {busy ? "保存并核对中…" : "确认保存"}
            </Button>
          )}
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
