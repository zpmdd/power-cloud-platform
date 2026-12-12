import { useState } from "react";

import { ClipboardCheck, RefreshCw } from "lucide-react";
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
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { type CatalogDevice, type ModelSetting, modelStatusLabels, settingFor } from "../_components/asset-model";
import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { confirmationReceived, type RegisterRow, registrationBlock } from "./registration";

type Actions = { row: RegisterRow; reload: () => void; review: () => void };

function ConfirmModel({ row, setting, reload, close, review }: Actions & { setting: ModelSetting; close: () => void }) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [checked, setChecked] = useState(false);
  const uncertain = Boolean(failure?.conflict);
  const dirty = checked || uncertain;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    uncertain
      ? "将重新读取台账和型号设置。已写入的记录不会撤销，请核对修订记录后再操作。"
      : "将取消本次型号选择，台账保持原样。",
  );
  useScopeChangeNotice(dirty || busy ? "请先完成或取消台账型号确认。" : undefined, { navigation: true });
  const canSave =
    checked &&
    !busy &&
    !uncertain &&
    role === "operator" &&
    setting.status === "enabled" &&
    row.stationId === station.id &&
    setting.stationId === station.id;
  function dismiss() {
    if (!busy) confirmDiscard(uncertain ? reload : close);
  }
  async function save(signal: AbortSignal) {
    try {
      const updated = await jsonRequest<RegisterRow | null>(
        role,
        stationPath(station.id, `assets/register/${encodeURIComponent(row.id)}/model`),
        signal,
        { method: "PUT", body: { version: row.version, model: setting.model, settingVersion: setting.version } },
      );
      if (updated && confirmationReceived(row, updated, setting)) return updated;
    } catch (error) {
      if (
        signal.aborted ||
        (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408)
      )
        throw error;
    }
    throw new ApiError("无法确定是否已登记，请先核对修订记录，避免重复确认。", 409);
  }
  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <DialogContent showCloseButton={!busy} className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>确认台账登记型号</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {station.name} · {row.id} · 台账 V{row.version}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm leading-relaxed">
          请核对设备与厂家。仅可登记本站已启用的现役型号，确认会新增一条台账修订记录。
        </p>
        <label className="has-checked:border-primary flex min-w-0 items-start gap-3 rounded-md border p-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-(--series-primary)"
            disabled={busy || uncertain}
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
            aria-label={`选择登记型号 ${setting.model}`}
          />
          <span className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
            <span className="block font-medium">
              {setting.model} · {setting.type}
            </span>
            <span className="text-muted-foreground block text-xs">
              {setting.manufacturer} · 设置 V{setting.version}
            </span>
            {setting.note && (
              <span className="block text-xs leading-5 whitespace-pre-wrap">型号备注　{setting.note}</span>
            )}
          </span>
        </label>
        <Failure failure={failure} />
        <DialogFooter className="flex-wrap">
          {uncertain && (
            <Button variant="outline" onClick={review}>
              核对修订记录
            </Button>
          )}
          <Button variant="outline" onClick={dismiss} disabled={busy}>
            {uncertain ? "重新加载" : "取消"}
          </Button>
          <Button
            disabled={!canSave}
            onClick={() => {
              if (!canSave) return;
              void execute(save, (saved) => {
                toast.success(`${row.id} 已登记型号 ${setting.model} · 台账 V${saved.version}`);
                reload();
              });
            }}
          >
            {busy ? "确认中…" : "确认登记"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}

export function RegisterModel({
  row,
  device,
  select,
  reload,
  review,
}: Actions & { device: CatalogDevice; select: () => void }) {
  const { role, station } = useStation();
  const [open, setOpen] = useState(false);
  const settings = useResource<ModelSetting[]>(role, stationPath(station.id, "assets/model-settings"));
  const setting = settingFor(settings.data, station.id, device.model);
  const unavailable = settings.error !== undefined || settings.data !== undefined;
  const block = setting ? registrationBlock(row, device, setting) : undefined;
  const eligible = setting && role === "operator" && block === null;
  const waiting = unavailable ? "暂时无法核对本站型号。仍可查看台账资料。" : "正在核对型号…";
  const notice = row.modelConfirmation ? "设置已更新，可核对后重新确认。" : "该设备尚未确认登记型号。";
  return (
    <section
      aria-label="本站型号登记"
      className="bg-muted/50 space-y-1.5 rounded-md px-3 py-2.5 text-xs leading-5 [overflow-wrap:anywhere]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">
          本站型号登记
          {setting && ` · ${modelStatusLabels[setting.status]}${setting.version ? ` V${setting.version}` : ""}`}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="刷新型号登记状态"
          title="刷新型号登记状态"
          onClick={settings.reload}
          disabled={open}
        >
          <RefreshCw />
        </Button>
      </div>
      <p className="text-muted-foreground">{setting ? (block ?? notice) : waiting}</p>
      {eligible && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            select();
            setOpen(true);
          }}
        >
          <ClipboardCheck />
          {row.modelConfirmation ? "重新确认型号" : "登记型号"}
        </Button>
      )}
      {eligible && open && (
        <ConfirmModel row={row} setting={setting} reload={reload} close={() => setOpen(false)} review={review} />
      )}
    </section>
  );
}
