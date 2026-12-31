import { type ReactNode, useState } from "react";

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
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { amount, parseReading, type Unit } from "./metering";
import { PlanVersions } from "./plan-detail";
import { type PlanKind, type PlanLine, planTypes } from "./plan-rows";
import { type PlanCheck, type PlanTrace, planMode, savePlanChange, usePlanMonth, usePlanTrace } from "./plan-trace";

export function usePlanDialog(close: () => void, reload: () => void) {
  const [locked, lock] = useState(false);
  const [edited, onEdit] = useState(false);
  const { confirmDiscard, discardDialog } = useDiscardChanges(edited);
  useScopeChangeNotice(edited || locked ? "请先保存或取消当前月计划。" : undefined, { navigation: true, month: true });
  return {
    lock,
    locked,
    edited,
    onEdit,
    discardDialog,
    cancel: () => {
      if (!locked) confirmDiscard(close);
    },
    refresh: () => {
      if (!locked) confirmDiscard(reload);
    },
    reload,
  };
}

type Guard = ReturnType<typeof usePlanDialog>;

export function planKwhText(kwh: number | null) {
  return `${amount(kwh, "kWh")}\u00a0kWh`;
}

export function PlanWithdrawalMonth({ trace }: { trace: PlanTrace }) {
  const { activeVersion, firstVersion, activeKwh } = trace;
  const first = firstVersion === activeVersion ? "本段首版" : `本段首版 V${firstVersion}`;
  return (
    <p className="text-balance tabular-nums">
      <span className="whitespace-nowrap">当月 V{activeVersion}</span>
      <span className="whitespace-nowrap">（{first}）</span>{" "}
      <span className="whitespace-nowrap">{planKwhText(activeKwh)}</span>{" "}
      <span className="whitespace-nowrap">→ 未填</span>
    </p>
  );
}

export function PlanChangeForm({
  trace,
  unit,
  guard,
  line,
  check,
}: {
  trace: PlanTrace;
  unit: Unit;
  guard: Guard;
  line?: PlanLine;
  check?: PlanCheck;
}) {
  const scope = useStation();
  const { busy, execute, failure } = useOperation();
  const [value, change] = useState("");
  const [reason, explain] = useState("");
  const [confirmed, confirm] = useState(false);
  const { source, stationId, period, latestVersion: version } = trace;
  const withdraw = planMode(trace) === "withdraw";
  const title = withdraw ? "撤回误录" : "重录";
  const range = unit === "kWh" ? "0 至 1000000000，限整数" : "0 至 100000，最多四位小数";
  const next = parseReading(value, unit);
  const ready =
    scope.role === "operator" && !busy && !failure && confirmed && !!trimFormText(reason) && (withdraw || next != null);
  const lastMonth = line && line.months.filter((m) => m.kwh !== null).length === 1;
  function save() {
    if (!ready) return;
    const reentry = next != null ? { action: "reentry" as const, kwh: next } : undefined;
    const event = withdraw ? { action: "withdraw" as const } : reentry;
    if (!event) return;
    guard.lock(true);
    void execute(
      (signal) => savePlanChange(scope, trace, event, reason, confirmed, signal, check),
      (apply) => {
        if (apply) apply();
        else guard.reload();
        toast.success(`${period} ${planTypes[source]}已${title} · V${withdraw ? version : version + 1}`);
      },
    ).finally(() => guard.lock(false));
  }
  return (
    <form
      className="space-y-4 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="bg-muted space-y-2 rounded-md p-3">
        {withdraw && line && line.total !== null && trace.activeKwh !== null ? (
          <>
            <PlanWithdrawalMonth trace={trace} />
            <p className="text-balance tabular-nums">
              年合计 <span className="whitespace-nowrap">{planKwhText(line.total)}</span>{" "}
              <span className="whitespace-nowrap">
                → {lastMonth ? "未填" : planKwhText(line.total - trace.activeKwh)}
              </span>
              {lastMonth && "，本类型退出年表"}。
            </p>
          </>
        ) : (
          <>
            <strong>
              {stationId} · {period} · {planTypes[source]}
            </strong>
            <p>
              原 V{trace.reentryOf} 已撤回，本次从空白起填，重录为 V{version + 1}。
            </p>
            <p className="wrap-anywhere whitespace-pre-wrap">原撤回原因　{trace.lastWithdrawal?.reason}</p>
          </>
        )}
        <p className="text-balance">
          仅变更本月该项计划。
          <br />
          实绩、其他计划、年度备注和原月历史均保留。
        </p>
        <details>
          <summary className="cursor-pointer">查看原月版本和依据</summary>
          <PlanVersions history={trace} unit="kWh" />
        </details>
      </div>
      {!withdraw && (
        <div className="space-y-2">
          <Label htmlFor="reentry-value">
            {planTypes[source]}（{unit}）
          </Label>
          <Input
            id="reentry-value"
            placeholder={range}
            inputMode={unit === "kWh" ? "numeric" : "decimal"}
            required
            value={value}
            disabled={busy}
            onChange={(event) => {
              change(event.target.value);
              confirm(false);
              guard.onEdit(Boolean(event.target.value || reason));
            }}
            aria-invalid={next === undefined}
          />
          {next === undefined && <p className="text-destructive text-sm">{range}</p>}
          {next === 0 && <p className="text-muted-foreground text-sm">将登记为零计划。</p>}
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="plan-change-reason">{title}原因</Label>
        <Textarea
          id="plan-change-reason"
          required
          maxLength={1000}
          value={reason}
          disabled={busy}
          onChange={(event) => {
            explain(event.target.value);
            confirm(false);
            guard.onEdit(Boolean(event.target.value || value));
          }}
        />
      </div>
      <Label className="items-start leading-snug">
        <input
          type="checkbox"
          checked={confirmed}
          disabled={busy}
          onChange={(event) => {
            confirm(event.target.checked);
            guard.onEdit(Boolean(event.target.checked || reason || value));
          }}
        />
        我已核对{withdraw ? "当月原值及版本" : "原撤回依据"}，确认
        {withdraw ? `撤回 V${version}` : `从 V${version} 续号重录`}（{period} · {planTypes[source]}）。
      </Label>
      <Failure failure={failure} onRefresh={guard.refresh} />
      <DialogFooter>
        <Button disabled={busy} type="button" variant="outline" onClick={guard.cancel}>
          取消
        </Button>
        <Button disabled={!ready} type="submit" variant={withdraw ? "destructive" : "default"}>
          {busy ? "正在核对…" : title}
        </Button>
      </DialogFooter>
    </form>
  );
}

// 月度对账、计量月表和年表仍用原初填表单。只有明确留有撤回依据时才走续号。
export function EmptyPlanDialog({
  source,
  period,
  unit,
  close,
  refresh,
  check,
  children,
}: {
  source: PlanKind;
  period: string;
  unit: Unit;
  close: () => void;
  refresh: () => void;
  check?: PlanCheck;
  children: ReactNode;
}) {
  const { station } = useStation();
  const lookup = usePlanTrace(station.id, source, period);
  const { trace, legacy } = lookup;
  const mode = trace && planMode(trace);
  const month = usePlanMonth({ stationId: station.id, source, period }, mode === "reentry");
  const guard = usePlanDialog(close, refresh);
  if (legacy || mode === "initial") return children;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) guard.cancel();
      }}
    >
      <DialogContent showCloseButton={!guard.locked} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {mode === "reentry" ? "重录" : "核对"}
            {planTypes[source]}
          </DialogTitle>
          <DialogDescription>
            {station.name} · {period}
          </DialogDescription>
        </DialogHeader>
        {!trace && <Pending {...lookup} />}
        {mode === "reentry" && !month.current && <Pending {...month} />}
        {trace &&
          mode === "reentry" &&
          month.current &&
          (month.current.kwh === null && month.current.version === null ? (
            <PlanChangeForm trace={trace} unit={unit} guard={guard} check={check} />
          ) : (
            <Pending error="计划已变化，请重新加载原月。" reload={refresh} />
          ))}
        {trace && mode !== "reentry" && (
          <Pending error="原月已有历史，无法按初填或重录办理，请刷新核对。" reload={refresh} />
        )}
        {guard.discardDialog}
      </DialogContent>
    </Dialog>
  );
}
