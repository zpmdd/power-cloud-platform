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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import {
  changeManualState,
  type Draft,
  type ManualRow,
  manualFields,
  manualTextFields,
  matchesManual,
  runStates,
  validManual,
  validStoppedOn,
} from "./register-manual";

export function RegisterDraft({
  draft,
  close,
  saved,
  reload,
  available,
}: {
  draft: Draft;
  close: () => void;
  saved: (row: ManualRow) => void;
  reload: () => void;
  available: boolean;
}) {
  const { station, role } = useStation();
  const { edit, copy } = draft;
  const createTitle = copy ? "复制为手工台账" : "新增设备 · 手工台账";
  const saveLabel = edit ? "保存修订" : "保存手工档案";
  const { busy, execute, failure } = useOperation();
  const [values, setValues] = useState(() => manualFields(draft));
  const [quantity, setQuantity] = useState(values.quantity?.toString() ?? "");
  const body = { ...values, quantity: quantity ? Number(quantity) : null };
  for (const [key] of manualTextFields) body[key] = trimFormText(body[key]);
  const conflict = Boolean(failure?.conflict);
  const dirty = !matchesManual(manualFields(draft), body);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty || conflict,
    conflict ? "将关闭表单并重新读取台账。请核对当前记录，避免重复保存。" : "关闭后将丢失尚未保存的手工台账资料。",
  );
  useScopeChangeNotice(dirty || busy ? "请先完成手工台账填写或取消。" : undefined, { navigation: true });
  const canSave =
    role === "operator" &&
    available &&
    !busy &&
    !conflict &&
    (!edit || (edit.stationId === station.id && dirty)) &&
    (body.runState !== "停运" || validStoppedOn(body.stoppedOn)) &&
    body.name &&
    body.type &&
    body.assetCode;
  function dismiss() {
    if (!busy)
      confirmDiscard(() => {
        close();
        if (conflict) reload();
      });
  }

  async function save(signal: AbortSignal) {
    const path = stationPath(station.id, "assets/register/manual");
    const uncertain = new ApiError("无法确认保存结果，请关闭表单后按内部资产编号核对台账，避免重复保存。", 409);
    let receipt: ManualRow;
    try {
      receipt = await jsonRequest<ManualRow>(
        role,
        edit ? `${path}/${edit.id}` : path,
        signal,
        edit ? { method: "PUT", body: { ...body, version: edit.version } } : { method: "POST", body },
      );
    } catch (error) {
      if (
        signal.aborted ||
        (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408)
      )
        throw error;
      throw uncertain;
    }
    if (
      !validManual(receipt, station.id) ||
      receipt.version !== (edit?.version ?? 0) + 1 ||
      (edit && receipt.id !== edit.id) ||
      receipt.id === copy?.id ||
      !matchesManual(receipt, body)
    )
      throw uncertain;

    const current = await jsonRequest<ManualRow>(role, `${path}/${receipt.id}`, signal).catch(() => null);
    if (
      !validManual(current, station.id) ||
      current.id !== receipt.id ||
      current.version !== receipt.version ||
      !matchesManual(current, body)
    ) {
      throw new ApiError(`已收到 V${receipt.version} 保存回执，但未核对到相同版本，请关闭后查看修订记录。`, 409);
    }
    return current;
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{edit ? "修改手工台账" : createTitle}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {station.id}
            {edit && ` · ${edit.id} · V${edit.version}`}
            {copy && ` · 复制自 ${copy.name}（${copy.id}）。请重新填写编号并核对运行状态`}。
            仅填写虚构资料。手工档案仅在本站设备台账显示，不接入采集或其他业务。
          </DialogDescription>
        </DialogHeader>
        <Failure failure={failure} />
        {!available && (
          <p role="status" className="text-sm">
            手工台账服务暂不可用，仅供填写，关闭后不保留内容。
          </p>
        )}
        <form
          id="register-manual"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave) void execute(save, saved);
          }}
        >
          <fieldset disabled={busy || conflict} className="grid min-w-0 gap-3 sm:grid-cols-2">
            {manualTextFields.map(([key, label, limit, required]) => (
              <div key={key} className="min-w-0 space-y-1.5">
                <Label htmlFor={`manual-${key}`}>
                  {label}
                  {required && "（必填）"}
                </Label>
                <Input
                  id={`manual-${key}`}
                  value={values[key]}
                  maxLength={limit}
                  required={required}
                  placeholder={key === "rated" ? "如 20 MVA 或 50 kW" : undefined}
                  onChange={(event) => setValues({ ...values, [key]: event.target.value })}
                  autoComplete="off"
                />
              </div>
            ))}
            <div className="space-y-1.5">
              <Label htmlFor="manual-quantity">数量（台）</Label>
              <Input
                id="manual-quantity"
                inputMode="numeric"
                pattern="[1-9][0-9]{0,8}"
                maxLength={9}
                title="请填写正整数，最多 9 位"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="manual-state">运行状态（手工登记）</Label>
              <Select
                value={values.runState}
                disabled={busy || conflict}
                onValueChange={(runState: ManualRow["runState"]) => setValues(changeManualState(values, runState))}
              >
                <SelectTrigger id="manual-state" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {runStates.map((state) => (
                    <SelectItem key={state} value={state}>
                      {state}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {values.runState === "停运" && (
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="manual-stopped-on">停运日期（必填）</Label>
                <Input
                  id="manual-stopped-on"
                  type="date"
                  required
                  min="0001-01-01"
                  max="9999-12-31"
                  value={values.stoppedOn ?? ""}
                  onChange={(event) => setValues({ ...values, stoppedOn: event.target.value || undefined })}
                />
                <p className="text-muted-foreground text-xs">停运后仍在册，退役须另行办理。</p>
              </div>
            )}
          </fieldset>
          <p className="text-muted-foreground mt-3 text-xs leading-relaxed">
            内部资产编号在本站手工台账中唯一，忽略大小写。额定容量和数量可分别留空，运行状态不代表实时工况。
          </p>
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={dismiss}>
            {conflict ? "关闭并刷新" : "取消"}
          </Button>
          <Button type="submit" form="register-manual" disabled={!canSave}>
            {busy ? "保存核对中…" : saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
