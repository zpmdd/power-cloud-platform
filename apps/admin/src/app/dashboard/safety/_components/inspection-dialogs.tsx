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
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { timestamp } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../../_components/scope";
import { Empty, Failure, Pending } from "../../_components/state";
import { sameValue } from "../../production/task-items";
import { Changes, Summary } from "./detail-dialog";
import { cancelInspection, cancellationTarget, cancelledPlans, validArchive } from "./inspection-cancellation";
import { type DialogState, type Inspection, safetyPath } from "./safety";

type Props = { close: () => void; open: (next: DialogState) => void };

export function InspectionArchive({ close, open }: Props) {
  const { role, station } = useStation();
  const [number, setNumber] = useState("");
  const id = number.trim();
  const plans = useResource<Inspection[]>(role, safetyPath(station.id, cancelledPlans));
  const rows = plans.data;
  const verified = rows && validArchive(rows, station.id);
  function view(original: string) {
    if (original) open({ type: "detail", kind: "inspections", id: original, archive: true });
  }
  return (
    <Dialog open onOpenChange={(value) => !value && close()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>检查原号档案</DialogTitle>
          <DialogDescription>查询范围不受台账筛选影响。</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            view(id);
          }}
        >
          <div className="min-w-0 flex-1 basis-48 space-y-2">
            <Label htmlFor="inspection-number">检查原号</Label>
            <Input
              id="inspection-number"
              placeholder="输入完整检查编号"
              value={number}
              onChange={(event) => setNumber(event.target.value)}
            />
          </div>
          <Button disabled={!id} type="submit">
            按原号查看
          </Button>
        </form>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">已撤销计划 · 不计入待检查</h3>
          <Button size="sm" variant="outline" onClick={plans.reload}>
            刷新档案
          </Button>
        </div>
        {!rows && <Pending {...plans} />}
        {rows && !verified && <p role="alert">本站已撤销计划未核清，请刷新档案。</p>}
        {verified && !rows.length && <Empty>本站暂无已撤销的检查计划</Empty>}
        {verified && rows.length > 0 && (
          <div className="min-w-0 divide-y">
            {rows.map((row) => (
              <button
                type="button"
                key={row.id}
                onClick={() => view(row.id)}
                className="hover:bg-muted/50 block w-full space-y-1 py-3 text-left text-sm [overflow-wrap:anywhere]"
              >
                <span className="block">
                  计划日 {row.plannedDate} · {row.unit} · {row.content}
                </span>
                <span className="text-muted-foreground block text-xs">
                  #{row.id} · V{row.version}
                </span>
              </button>
            ))}
          </div>
        )}
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}

export function CancellationBasis({ row }: { row: Inspection }) {
  const revision = row.history.findLast((entry) => entry.action === "revise");
  return (
    <div className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
      <Summary row={row} />
      {revision?.before && revision.after ? (
        <>
          <p className="whitespace-pre-wrap">
            最近修订 V{revision.version} · {timestamp(revision.at)}（北京时间） · {revision.note}
          </p>
          <Changes before={revision.before} after={revision.after} plan />
        </>
      ) : (
        <p>原计划尚未修订。</p>
      )}
      <p>
        本站关联隐患 {row.linkedHazardCount ?? "未核清"}{" "}
        项（含已销号）。仅撤销本单，保留原号和历次记录，不再执行或修改。
      </p>
    </div>
  );
}

type CancelProps = Props & {
  row: Inspection;
  refresh: () => void;
  done: (result: { saved: Inspection; active: Inspection[] }) => void;
};

export function CancelInspectionDialog({ row, close, open, refresh, done }: CancelProps) {
  const { role, station, actorId } = useStation();
  const request = useResource<Inspection>(
    role,
    safetyPath(station.id, `inspections/${encodeURIComponent(row.id)}?includeCancellation=1`),
  );
  const { busy, failure, execute } = useOperation();
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const dirty = Boolean(reason || confirmed);
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "离开将清除本次撤销原因和确认项。");
  useScopeChangeNotice(busy || dirty ? "请先完成核对或关闭撤销计划窗口。" : undefined, {
    month: true,
    navigation: true,
  });
  const current = request.data;
  const ready = current && role === "operator" && sameValue(row, current) && cancellationTarget([current], station.id);
  const blocked = busy || Boolean(failure);
  const enabled = ready && !blocked && confirmed && trimFormText(reason) && Array.from(reason).length <= 1000;
  function leave(next?: DialogState) {
    if (busy) return;
    confirmDiscard(() => {
      if (failure || !ready) refresh();
      if (next) open(next);
      else close();
    });
  }
  function submit() {
    if (!enabled || !ready) return;
    void execute((signal) => cancelInspection(signal, role, actorId, station.id, ready, reason, confirmed), done);
  }
  return (
    <Dialog open onOpenChange={(value) => !value && leave()}>
      <DialogContent className="sm:max-w-xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>撤销误排检查计划</DialogTitle>
          <DialogDescription>
            {station.name} · #{row.id} · V{row.version}
          </DialogDescription>
        </DialogHeader>
        {!current && <Pending {...request} />}
        {current && !ready && <p role="alert">当前计划或关联依据与所选记录不符，不能撤销。请查看原号档案。</p>}
        {ready && (
          <>
            <CancellationBasis row={ready} />
            <div className="space-y-2">
              <Label htmlFor="cancel-reason">撤销原因（必填）</Label>
              <Textarea
                id="cancel-reason"
                required
                maxLength={1000}
                value={reason}
                disabled={blocked}
                onChange={(event) => {
                  setReason(event.target.value);
                  setConfirmed(false);
                }}
              />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={confirmed}
                disabled={blocked || !trimFormText(reason)}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              已核对原号和版本，确认本单误排、未执行，撤销后仅保留档案。
            </label>
            <Failure failure={failure} />
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => leave()} disabled={busy}>
            关闭
          </Button>
          {(!ready || failure) && (
            <Button
              variant="outline"
              onClick={() => leave({ type: "detail", kind: "inspections", id: row.id, archive: true })}
              disabled={busy}
            >
              查看原号档案
            </Button>
          )}
          <Button variant="destructive" disabled={!enabled} onClick={submit}>
            {busy ? "正在核对结果…" : "确认撤销计划"}
          </Button>
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
