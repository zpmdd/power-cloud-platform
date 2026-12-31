import { type ReactNode, useId, useLayoutEffect, useState } from "react";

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
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import {
  type ModelSetting,
  type RegistrationStatus,
  type SettingChange,
  settingChange,
  validRegisteredName,
  verifiedSetting,
} from "./model-registration";

export function ModelSettingEditor({
  trigger,
  setting,
  close,
  reload,
  saved,
  setBlocked,
  children,
}: {
  trigger: HTMLButtonElement;
  setting: ModelSetting;
  close: () => void;
  reload: () => void;
  saved: (next: ModelSetting) => void;
  setBlocked: (blocked: boolean) => void;
  children: ReactNode;
}) {
  const { station, role } = useStation();
  const formId = useId();
  const { busy, failure, execute } = useOperation();
  const initial = setting.status === "enabled" || setting.status === "disabled" ? setting.status : undefined;
  const [status, setStatus] = useState<RegistrationStatus | undefined>(initial);
  const previousName = setting.registeredManufacturerName ?? "";
  const [registeredName, setRegisteredName] = useState(previousName);
  const validName = validRegisteredName(registeredName.trim());
  const [note, setNote] = useState(setting.note);
  const [reason, setReason] = useState("");
  const review = Boolean(failure?.conflict);
  const dirty =
    review || initial !== status || registeredName !== previousName || note !== setting.note || reason !== "";
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    review
      ? "请先核对设置历史。继续将清除输入并重读本站设置，已写入的记录不会撤销。"
      : `将放弃型号 ${setting.model} 尚未保存的登记设置。`,
  );
  useScopeChangeNotice(dirty || busy ? "请先完成或取消型号登记设置。" : undefined, { navigation: true });
  useLayoutEffect(() => {
    setBlocked(true);
    return () => setBlocked(false);
  }, [setBlocked]);
  const change = settingChange(setting, status, note, reason, registeredName);
  const disabled = busy || review || role !== "operator" || setting.stationId !== station.id;
  const noteLength = Array.from(note.trim()).length;
  const reasonLength = Array.from(reason.trim()).length;

  function dismiss() {
    if (!busy) confirmDiscard(review ? reload : close);
  }

  async function save(body: SettingChange, signal: AbortSignal) {
    try {
      const receipt = await jsonRequest<ModelSetting | null>(
        role,
        stationPath(station.id, `assets/model-settings/${encodeURIComponent(setting.model)}`),
        signal,
        { method: "PUT", body },
      );
      const result = verifiedSetting(setting, body, receipt);
      if (result) return result;
    } catch (error) {
      if (
        signal.aborted ||
        (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408)
      )
        throw error;
    }
    throw new ApiError("未能确认设置是否已保存，请先核对设置历史，避免重复提交。", 409);
  }

  return (
    <Dialog open onOpenChange={(value) => !value && dismiss()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-xl"
        showCloseButton={!busy}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle>型号登记设置</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {station.name} · {setting.model} · {initial ? `设置 V${setting.version}` : "首次设置"}
          </DialogDescription>
        </DialogHeader>
        <form
          id={formId}
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled || !change) return;
            void execute(
              (signal) => save(change, signal),
              (next) => {
                toast.success(`${next.model} 登记设置已保存 · V${next.version}`);
                saved(next);
              },
            );
          }}
        >
          <fieldset disabled={disabled} className="min-w-0 space-y-4">
            <legend className="mb-3 font-medium wrap-anywhere">
              {setting.type} · 目录厂家　{setting.manufacturer} · 全站关联 {setting.deviceIds.length} 台
            </legend>
            <div className="space-y-2">
              <div className="flex flex-wrap gap-4">
                {(["enabled", "disabled"] as const).map((value) => (
                  <label key={value} className="flex items-center gap-2 text-sm font-medium">
                    <input
                      type="radio"
                      name="registration-status"
                      value={value}
                      checked={status === value}
                      onChange={() => setStatus(value)}
                      className="size-4 accent-(--series-primary)"
                      required
                    />
                    {value === "enabled" ? "启用登记" : "停用登记"}
                  </label>
                ))}
              </div>
              <p className="text-muted-foreground text-sm">仅影响本站新登记，原有登记与现役设备不变。</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="model-registered-name">厂家工商全称（选填，未核验）</Label>
              <Input
                id="model-registered-name"
                value={registeredName}
                onChange={(event) => setRegisteredName(event.target.value)}
                aria-invalid={!validName}
                placeholder="仅填虚构资料，最多 100 字"
              />
              {!validName && (
                <p role="alert" className="text-destructive text-sm">
                  全称须为不超过 100 字的单行文本。
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="model-setting-note" className="flex-wrap justify-between">
                型号备注（选填）
                <span className="text-muted-foreground font-normal tabular-nums">{noteLength} / 300 字</span>
              </Label>
              <Textarea
                id="model-setting-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                aria-invalid={noteLength > 300}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="model-setting-reason" className="flex-wrap justify-between">
                设置原因（必填）
                <span className="text-muted-foreground font-normal tabular-nums">{reasonLength} / 200 字</span>
              </Label>
              <Textarea
                id="model-setting-reason"
                value={reason}
                required
                onChange={(event) => setReason(event.target.value)}
                aria-invalid={reasonLength > 200 || (reason !== "" && !reasonLength)}
              />
            </div>
          </fieldset>
          {(noteLength > 300 || reasonLength > 200 || (reason !== "" && !reasonLength)) && (
            <p role="alert" className="text-destructive text-sm">
              备注最多 300 字，原因须填写 1 至 200 字，首尾空白不计。
            </p>
          )}
          {reasonLength > 0 &&
            initial &&
            initial === status &&
            registeredName.trim() === previousName &&
            note.trim() === setting.note && (
              <p role="status" className="text-muted-foreground text-sm">
                仅填写原因无法保存，登记设置尚未更改。
              </p>
            )}
          <Failure failure={failure} onRefresh={dismiss} />
          {review && children}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>
            取消
          </Button>
          <Button type="submit" form={formId} disabled={disabled || !change}>
            {busy ? "正在保存…" : "保存设置"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
