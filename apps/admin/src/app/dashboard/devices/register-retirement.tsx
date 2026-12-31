import { useState } from "react";

import { Archive } from "lucide-react";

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
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { RowAction } from "../assets/row-actions";
import { focusDirectoryTitle } from "../organization/directory-actions";
import {
  type ManualRow,
  retirementReceived,
  sameManualVersion,
  validManual,
  validManualHistory,
  validManualList,
} from "./register-manual";
import { ManualValues } from "./register-manual-details";
import type { DeviceRow } from "./register-rows";

type Source = { one: DeviceRow | ManualRow | undefined } | { row: DeviceRow | ManualRow };

export function RetireButton(props: Source & { blocked: boolean; review: (row: ManualRow) => void }) {
  const inline = "row" in props;
  const row = inline ? props.row : props.one;
  if (inline && row?.source !== "manual") return null;
  const target = row?.source === "manual" && !row.retirement && !props.blocked ? row : undefined;
  const label = target ? `退役留档 ${target.name} · ${target.id} · V${target.version}` : "退役留档";
  if (inline)
    return (
      <RowAction
        label={label}
        title={target ? label : "当前档案暂不能退役，请核对登记和筛选状态"}
        dialog
        disabled={!target}
        choose={() => target && props.review(target)}
      >
        退役留档
      </RowAction>
    );
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-haspopup="dialog"
      aria-label="退役留档所选手工档案"
      title={label}
      disabled={!target}
      onClick={target && (() => props.review(target))}
    >
      <Archive />
      退役留档
    </Button>
  );
}

export function RetireManual({
  row,
  close,
  refresh,
  saved,
}: {
  row: ManualRow;
  close: () => void;
  refresh: () => void;
  saved: (receipt: ManualRow, active: ManualRow[]) => void;
}) {
  const { station, role } = useStation();
  const root = stationPath(station.id, "assets/register/manual");
  const path = `${root}/${row.id}`;
  const eligible = role === "operator" && validManual(row, station.id);
  const detail = useResource<ManualRow>(role, eligible ? path : null);
  const current = eligible && !!detail.data && sameManualVersion(detail.data, row);
  const [input, setInput] = useState("");
  const reason = trimFormText(input);
  const { busy, failure, execute } = useOperation();
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    !!input,
    failure ? "关闭后将刷新清单，请按原号核对退役档案，勿重复提交。" : "离开将丢失尚未提交的退役原因。",
  );
  useScopeChangeNotice(busy || input ? "请先完成退役确认或取消当前操作。" : undefined, { navigation: true });
  const loading = eligible && detail.data === undefined && !detail.error;
  const needsRefresh = !!failure || (!loading && !current);
  const invalidReason = Array.from(reason).length > 200 || /^[=+@-]/.test(reason.normalize("NFKC"));
  const canSubmit = current && !busy && !failure && !!reason && !invalidReason;

  function dismiss() {
    if (!busy) confirmDiscard(needsRefresh ? refresh : close);
  }

  async function retire(signal: AbortSignal) {
    const uncertain = new ApiError("未能核对退役结果。", 409);
    const receipt = await jsonRequest<ManualRow>(role, `${path}/retire`, signal, {
      method: "POST",
      body: { version: row.version, reason, confirmed: true },
    });
    if (!retirementReceived(row, reason, receipt)) throw uncertain;
    const [latest, history, active, retired] = await Promise.all([
      jsonRequest<ManualRow>(role, path, signal),
      jsonRequest<ManualRow[]>(role, `${path}/history`, signal),
      jsonRequest<ManualRow[]>(role, root, signal),
      jsonRequest<ManualRow[]>(role, `${root}/retired`, signal),
    ]);
    if (
      !sameManualVersion(latest, receipt) ||
      !validManualHistory(history, receipt) ||
      !sameManualVersion(history[1], row) ||
      !validManualList(active, station.id) ||
      active.some((entry) => entry.id === row.id) ||
      !validManualList(retired, station.id, true) ||
      !retired.some((entry) => sameManualVersion(entry, receipt))
    )
      throw uncertain;
    return { receipt, active };
  }

  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        showCloseButton={!busy}
        onOpenAutoFocus={focusDirectoryTitle}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>手工台账退役留档</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {station.id} · 登记 ID {row.id} · V{row.version}
          </DialogDescription>
        </DialogHeader>
        {loading && <Pending {...detail} />}
        {!loading && !current && (
          <p role="alert" className="text-destructive text-sm">
            未核对到同一版在册档案，请关闭并刷新清单。
          </p>
        )}
        {current && (
          <>
            <div className="space-y-2 wrap-anywhere">
              <p className="font-medium">
                {row.name} · {row.type} · {row.assetCode} · {row.runState}
              </p>
              <details>
                <summary className="w-fit cursor-pointer text-(--series-primary)">查看在册资料</summary>
                <div className="pt-3">
                  <ManualValues row={row} nameInTitle />
                </div>
              </details>
            </div>
            <div id="retire-effects" className="bg-muted space-y-2 rounded-lg p-3">
              <p className="font-medium">
                确认后新增退役版 V{row.version + 1}
                ，退出在册清单且不能再修订。原编号仍占用，历版可在“已退役手工档案”查阅。
              </p>
              <p>退役不操作设备，不改变已存线路。重读后新线路不能再选此档案。</p>
              {row.type === "组件" && (
                <p>
                  重读后整站组件汇总不再计入此档案{row.quantity != null && `及登记的 ${row.quantity} 台`}
                  ，接入设备计数不变。
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="retire-reason">退役原因（必填，1 至 200 字）</Label>
              <Input
                id="retire-reason"
                value={input}
                required
                aria-invalid={invalidReason}
                aria-describedby={invalidReason ? "retire-reason-error" : undefined}
                autoComplete="off"
                disabled={busy || !!failure}
                onChange={(event) => setInput(event.target.value)}
              />
              {invalidReason && (
                <p id="retire-reason-error" role="alert" className="text-destructive text-sm">
                  退役原因最多 200 字，不能以 =、+、-、@ 开头。
                </p>
              )}
            </div>
          </>
        )}
        {failure && (
          <p role="alert" className="text-destructive text-sm">
            {failure.conflict ? failure.message : "未能核对退役结果。"}{" "}
            请关闭并刷新，按原号核对在册与退役档案，勿重复提交。
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>
            {needsRefresh ? "关闭并刷新" : "取消"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            aria-describedby={current ? "retire-effects" : undefined}
            disabled={!canSubmit}
            onClick={() => {
              if (canSubmit) void execute(retire, ({ receipt, active }) => saved(receipt, active));
            }}
          >
            {busy ? "正在提交并核对…" : "确认退役留档"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
