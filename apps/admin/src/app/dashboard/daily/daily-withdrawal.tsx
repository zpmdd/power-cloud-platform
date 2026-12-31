import { useState } from "react";

import { Undo2 } from "lucide-react";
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
import { useOperation } from "@/hooks/use-resource";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { GenerationKept, IndependentValues } from "../metering/daily-history";
import {
  canWithdraw,
  type DailyListCheck,
  type DailyTrace,
  sameDay,
  saveDailyChange,
  useDailyTrace,
  useOriginalDay,
} from "../metering/daily-trace";
import type { Reading, Unit } from "../metering/metering";

type Props = { unit: Unit; list: DailyListCheck; refresh: () => void };

export function DailyWithdrawal({ row, ...props }: Props & { row?: Reading }) {
  const [open, setOpen] = useState(false);
  const { trace, legacy, error } = useDailyTrace(row?.version ? row.date : undefined);
  const ready = row && trace && canWithdraw(trace, row);
  let hint = "仅可撤回本页唯一勾选且人工履历完整的整份独立日报。";
  if (row) {
    if (row.version === null) hint = "该日无有效独立值，发电量请查发电日报。";
    else if (legacy || (trace && !trace.supportsWithdrawalAndReentry)) hint = "当前服务不支持撤回，仍可修订已有记录。";
    else if (!trace) hint = error ?? "正在核对原日版本…";
    else if (!ready) hint = "该日原版有变化或人工履历不可核，请刷新或按日查留痕。";
  }
  return (
    <>
      <Button type="button" disabled={!ready} variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Undo2 />
        撤回误录
      </Button>
      {row && !ready && (
        <span role="status" className="text-muted-foreground text-sm">
          {hint}
        </span>
      )}
      {open && ready && <ConfirmWithdrawal {...props} row={row} trace={trace} close={() => setOpen(false)} />}
    </>
  );
}

export function WithdrawalImpact({ row, unit }: { row: Reading; unit: Unit }) {
  return (
    <div className="space-y-2 text-sm">
      <GenerationKept day={row} unit={unit} />
      <p className="text-balance">
        撤回后，独立日报的日值和明细全部恢复未填，原版留痕可查。
        <br />
        {row.generationVersion === null
          ? "当天无发电记录，该日将退出有效清单。"
          : "当天的发电记录保留，列表按原限电条件刷新。"}
      </p>
    </div>
  );
}

function ConfirmWithdrawal({
  row,
  trace,
  unit,
  list,
  refresh,
  close,
}: Props & { row: Reading; trace: DailyTrace; close: () => void }) {
  const scope = useStation();
  const { station } = scope;
  const current = useOriginalDay(row.date);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const { busy, failure, execute } = useOperation();
  const { confirmDiscard, discardDialog } = useDiscardChanges(!!reason || confirmed);
  useScopeChangeNotice("请先完成或取消独立日报撤回。", { month: true, navigation: true });
  const blocked = busy || !!failure;
  const matches = current.ready && sameDay(current.day, row);
  const submit = matches && !blocked && confirmed && !!trimFormText(reason);
  function cancel() {
    if (!busy) confirmDiscard(failure ? refresh : close);
  }
  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>撤回误录的独立日报</DialogTitle>
          <DialogDescription className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span>{station.name}</span>
            <span>站号 {station.id}</span>
            <span className="whitespace-nowrap tabular-nums">{row.date}</span>
            <span className="text-balance">
              {trace.firstVersion === trace.activeVersion
                ? `当前 V${trace.activeVersion} · 本段首版`
                : `本段首版 V${trace.firstVersion} · 当前 V${trace.activeVersion}`}
            </span>
          </DialogDescription>
        </DialogHeader>
        {!current.ready && <Pending {...current} />}
        {current.ready && !matches && <Pending error="该日来源或版本已变化，请刷新列表重新选择。" reload={refresh} />}
        {matches && (
          <>
            <WithdrawalImpact row={row} unit={unit} />
            <IndependentValues values={row} unit={unit} />
            <div className="space-y-2">
              <Label htmlFor="daily-withdrawal-reason">撤回原因（必填）</Label>
              <Textarea
                id="daily-withdrawal-reason"
                value={reason}
                maxLength={1000}
                required
                disabled={blocked}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <Label className="items-start leading-snug">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={blocked}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              我已核对日期和两项来源，确认仅撤回独立日报 V{row.version}。
            </Label>
            <Failure failure={failure} />
          </>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={cancel}>
            {failure ? "关闭并刷新" : "取消"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!submit}
            onClick={() => {
              if (!submit) return;
              void execute(
                (signal) =>
                  saveDailyChange(scope, trace, { action: "withdraw", day: row }, reason, confirmed, signal, list),
                (result) => {
                  list.apply(result, row.date);
                  toast.success(`${row.date} 独立日报 V${row.version} 已撤回，可按日查留痕`);
                },
              );
            }}
          >
            {busy ? "正在核对…" : "确认撤回误录"}
          </Button>
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
