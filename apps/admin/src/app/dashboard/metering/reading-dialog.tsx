import { useRef, useState } from "react";

import { ArrowRight } from "lucide-react";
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
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { type Role, roles, timestamp } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";
import { stationOptions } from "@/lib/station-options";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { ReportBasis } from "../reports/energy-chart";
import { Choice } from "./controls";
import { DetailFields, detailInputs, detailKeys, detailLabel, detailPatch, detailText } from "./daily-details";
import { GenerationKept, TraceHistory } from "./daily-history";
import { type DailyListCheck, fillMode, saveDailyChange, useDailyTrace, useOriginalDay } from "./daily-trace";
import {
  amount,
  dailyFields,
  decimal,
  type Field,
  flag,
  labels,
  parseReading,
  readingDigits,
  type Target,
  type Unit,
  type Values,
} from "./metering";
import { EmptyPlanDialog } from "./plan-change";
import { PlanHistory } from "./plan-detail";
import type { PlanCheck } from "./plan-trace";

type ChangedValues = Values & { generationKwh?: number | null };
export type Change = {
  before: ChangedValues | null;
  after: ChangedValues;
  version: number;
  reason: string;
  role: Role;
  at: string;
};

type ReadingKey = Exclude<keyof ChangedValues, "details">;

function precisionHint(digits: number) {
  return digits ? `最多 ${digits} 位小数` : "仅限整数";
}

function display(key: ReadingKey, values: ChangedValues | null, unit: Unit) {
  if (key === "limited") return flag(values?.limited ?? null);
  const value = values?.[key];
  return value == null ? "—" : `${amount(value, unit)} ${unit}`;
}

function Changes({ path, unit }: { path: string; unit: Unit }) {
  const { role } = useStation();
  const result = useResource<Change[]>(role, `${path}/history`);
  if (!result.data) return <Pending {...result} />;
  return <ChangeList changes={result.data} unit={unit} />;
}

function changeLabel(entry: Change, independent: boolean) {
  if (entry.before) return "修订";
  return independent && entry.version > 1 ? "本段首版" : "新增";
}

export function ChangeList({
  changes,
  unit,
  independent = false,
}: {
  changes: Change[];
  unit: Unit;
  independent?: boolean;
}) {
  if (!changes.length) return <Empty>暂无修订记录</Empty>;
  return (
    <ol className="divide-y">
      {changes
        .slice()
        .reverse()
        .map((entry) => (
          <li key={entry.version} className="space-y-2 py-3 first:pt-0">
            <div className="text-muted-foreground flex flex-wrap items-baseline gap-2 text-sm">
              <strong className="text-sm text-(--series-primary)">
                V{entry.version} · {changeLabel(entry, independent)}
              </strong>
              {roles[entry.role].name}
              {entry.at && ` · ${timestamp(entry.at)}`}
            </div>
            {(Object.keys(entry.after) as (keyof ChangedValues)[])
              .filter(
                (key): key is ReadingKey => key !== "details" && (entry.before?.[key] ?? null) !== entry.after[key],
              )
              .map((key) => (
                <div key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm tabular-nums">
                  <span className="text-muted-foreground mr-auto">
                    {key === "generationKwh" ? "发电量" : labels[key]}
                  </span>
                  <span className="whitespace-nowrap">{display(key, entry.before, unit)}</span>
                  <span className="inline-flex items-center gap-2 whitespace-nowrap">
                    <ArrowRight aria-label="变更为" className="text-muted-foreground size-3.5" />
                    {display(key, entry.after, unit)}
                  </span>
                </div>
              ))}
            {detailKeys
              .filter((key) => (entry.before?.details?.[key] ?? null) !== (entry.after.details?.[key] ?? null))
              .map((key) => (
                <div key={key} className="space-y-1 text-[0.8125rem] [overflow-wrap:anywhere] whitespace-pre-wrap">
                  <div className="text-muted-foreground">{detailLabel(key, unit)}</div>
                  <p>原值　{detailText(entry.before?.details, key, unit)}</p>
                  <p>现值　{detailText(entry.after.details, key, unit)}</p>
                </div>
              ))}
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{entry.reason}</p>
          </li>
        ))}
    </ol>
  );
}

type DialogProps = {
  target: Target;
  onCloseAutoFocus?: (event: Event) => void;
  onDailySaved?: (period: string) => void;
  availableDates?: string[];
  list?: DailyListCheck;
  checkPlan?: PlanCheck;
  unit: Unit;
  close: () => void;
  refresh: () => void;
};

export function ReadingDialog(props: DialogProps) {
  const [period, setPeriod] = useState(props.target.period);
  const form = <ReadingForm key={period} {...props} period={period} setPeriod={setPeriod} />;
  const { target, unit, close, refresh, checkPlan } = props;
  if (target.kind !== "plans" || target.history || target.version !== null) return form;
  return (
    <EmptyPlanDialog source="export" period={period} unit={unit} close={close} refresh={refresh} check={checkPlan}>
      {form}
    </EmptyPlanDialog>
  );
}

function ReadingForm({
  target,
  onCloseAutoFocus,
  onDailySaved,
  availableDates,
  list,
  unit,
  close,
  refresh,
  period,
  setPeriod,
}: DialogProps & {
  period: string;
  setPeriod: (date: string) => void;
}) {
  const scope = useStation();
  const { station, stations, role } = scope;
  const { busy, failure, execute } = useOperation();
  const isPlan = target.kind === "plans";
  const fields: readonly Field[] = isPlan ? ["kwh"] : dailyFields;
  const path = stationPath(station.id, `metering/${target.kind}/${period}`);
  const filling = !isPlan && target.version === null;
  const original: Values = filling ? {} : target.values;
  const [draft, setDraft] = useState(() => detailInputs(original.details, unit));
  const { patch, errors } = detailPatch(draft, original.details, unit);
  const changedDetails = !isPlan && Object.keys(patch).length > 0;
  const [history, setHistory] = useState(target.history);
  const heading = useRef<HTMLHeadingElement>(null);
  function switchPanel() {
    heading.current?.focus();
    setHistory(!history);
  }
  const [planTouched, setPlanTouched] = useState(false);
  const firstReading = useRef<HTMLInputElement>(null);
  const dayHistory = !isPlan && history;
  const lookup = useDailyTrace(filling || dayHistory ? period : undefined);
  const trace = lookup.trace;
  const mode = filling && trace ? fillMode(trace) : undefined;
  const reentry = mode === "reentry" ? trace : undefined;
  const current = useOriginalDay(reentry?.period);
  const [confirmed, setConfirmed] = useState(false);
  const ready =
    !filling ||
    lookup.legacy ||
    mode === "initial" ||
    (!!reentry && current.ready && (!current.day || current.day.version === null));
  const blocked = !ready || busy || (!!reentry && !!failure);
  const [reason, setReason] = useState("");
  const [status, setStatus] = useState(String(original.limited ?? "unknown"));
  const [inputs, setInputs] = useState(() =>
    Object.fromEntries(fields.map((field) => [field, decimal(original[field] ?? null, unit)])),
  );
  const values: Values = {};
  let invalid = !isPlan && Object.keys(errors).length > 0;
  for (const field of fields) {
    values[field] = parseReading(inputs[field], unit, field);
    if (values[field] === undefined) invalid = true;
  }
  if (!isPlan) values.limited = status === "unknown" ? null : status === "true";
  const hasValue =
    Object.values(values).some((value) => value != null) ||
    (!isPlan && detailKeys.some((key) => (key in patch ? patch[key] : original.details?.[key]) != null));
  const changed =
    changedDetails ||
    (Object.keys(values) as (keyof Values)[]).some((field) => values[field] !== (original[field] ?? null));
  const dirty = Boolean(invalid || changed || reason || confirmed);
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty);
  const cancel = () => {
    if (!busy) confirmDiscard(reentry && failure ? refresh : close);
  };
  const notice = isPlan ? "请先保存或取消当前月计划。" : "请先保存或取消当前日报。";
  useScopeChangeNotice(busy || dirty ? notice : undefined, {
    month: true,
    navigation: true,
  });
  const canSave =
    role === "operator" &&
    !blocked &&
    (!reentry || confirmed) &&
    !failure?.conflict &&
    (reentry ? trimFormText(reason) : reason.trim()) &&
    !invalid &&
    changed &&
    hasValue;
  const name = isPlan ? "上网计划" : "独立电量日报";
  const ordinary = target.version === null ? "新增" : "修订";
  const action = reentry ? "重录" : ordinary;
  const range = unit === "万 kWh" ? "0 至 100000" : "0 至 1000000000";
  const previewUnit = unit === "万 kWh" ? "kWh" : "万 kWh";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className={`grid-rows-[auto_minmax(0,1fr)_auto] wrap-anywhere ${isPlan ? "sm:max-w-lg" : "sm:max-w-3xl"}`}
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(event) => {
          if (availableDates && !history) return;
          const first = firstReading.current;
          const start = first && !first.disabled ? first : heading.current;
          if (!start) return;
          event.preventDefault();
          start.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            {history ? `${name}记录` : action + name}
          </DialogTitle>
          <DialogDescription>
            {stationOptions(stations).label(station)}
            {reentry && `（${station.id}）`} · {period}
            {history && isPlan && ` · ${unit}`}
            {target.version && ` · V${target.version}`}
          </DialogDescription>
        </DialogHeader>
        {history ? (
          <div className="min-h-0 overflow-y-auto overscroll-contain">
            {isPlan && (
              <PlanHistory
                source="export"
                period={period}
                version={target.version}
                value={target.values.kwh ?? null}
                unit={unit}
              />
            )}
            {dayHistory && (lookup.legacy || trace?.events.length === 0) && <Changes path={path} unit={unit} />}
            {trace && trace.events.length > 0 && <TraceHistory trace={trace} unit={unit} />}
            {dayHistory && !lookup.legacy && !trace && <Pending {...lookup} />}
          </div>
        ) : (
          <form
            id="metering-edit"
            className="-mx-1 min-h-0 space-y-4 overflow-y-auto overscroll-contain px-1 py-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSave) return;
              if (reentry) {
                const change = {
                  action: "reentry" as const,
                  day: current.day,
                  values: { ...values, ...(changedDetails ? { details: patch } : {}) },
                };
                void execute(
                  (signal) => saveDailyChange(scope, reentry, change, reason, confirmed, signal, list),
                  (result) => {
                    if (list) list.apply(result, period);
                    else refresh();
                    toast.success(`${period} 独立日报已重录 · V${reentry.latestVersion + 1}`);
                  },
                );
                return;
              }
              void execute(
                async (signal) => {
                  const version = target.version ?? 0;
                  const saved = await jsonRequest<
                    (Values & { stationId: string; period: string; version: number }) | null
                  >(role, path, signal, {
                    method: target.version === null ? "POST" : "PUT",
                    body: {
                      ...values,
                      ...(changedDetails ? { details: patch } : {}),
                      version,
                      reason: reason.trim(),
                    },
                  });
                  if (
                    !isPlan &&
                    (saved?.stationId !== station.id ||
                      saved.period !== period ||
                      saved.version !== version + 1 ||
                      detailKeys.some((key) => key in patch && (saved.details?.[key] ?? null) !== patch[key]))
                  )
                    throw new ApiError("保存结果与当前日报不符，请重载核对后再操作。", 409);
                },
                () => {
                  toast.success(`${period} ${name}已${action}`);
                  if (!isPlan) onDailySaved?.(period);
                  refresh();
                },
              );
            }}
          >
            {!isPlan && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                {availableDates && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Label htmlFor="reading-date">缺报日期</Label>
                    <Choice
                      id="reading-date"
                      label="填报日期"
                      value={period}
                      options={Object.fromEntries(availableDates.map((date) => [date, date]))}
                      change={(date) => {
                        if (date !== period) confirmDiscard(() => setPeriod(date));
                      }}
                      disabled={busy}
                    />
                  </div>
                )}
                <ReportBasis label="填报范围">
                  <p>仅保存独立日报，日发电量在发电日报中维护。各项损失单列，不改写其他读数。</p>
                  <p>
                    留空为缺报，0 为实报。电量范围 {range} {unit}，上网和下网
                    {precisionHint(readingDigits(unit, "exportKwh"))}，其他电量{precisionHint(readingDigits(unit))}。
                  </p>
                  {availableDates && <p>仅列缺报日期，切换日期后从空白起填。</p>}
                </ReportBasis>
              </div>
            )}
            {filling && lookup.legacy && <p className="text-sm">当前服务不提供原日留痕，沿用原补录方式。</p>}
            {filling && !lookup.legacy && !trace && <Pending {...lookup} />}
            {mode === "unavailable" && trace && (
              <>
                <p role="alert">已有历史，当前无法按初填或重录办理，请核对原日留痕并刷新列表。</p>
                <TraceHistory trace={trace} unit={unit} />
                <Button type="button" variant="outline" onClick={refresh}>
                  刷新列表
                </Button>
              </>
            )}
            {reentry && !current.ready && <Pending {...current} />}
            {reentry && current.ready && !ready && (
              <Pending error="原日已有有效独立值，请刷新后重新选择。" reload={refresh} />
            )}
            {reentry && ready && (
              <div className="space-y-2 rounded-lg border p-3 text-sm">
                <p>
                  原 V{reentry.reentryOf} 已撤回 · 本次重录 V{reentry.latestVersion + 1}。所有读数及明细从空白起填。
                </p>
                <p className="wrap-anywhere whitespace-pre-wrap">原撤回原因　{reentry.events.at(-1)?.reason}</p>
                <GenerationKept day={current.day} unit={unit} />
                <details>
                  <summary className="cursor-pointer">核对原日版本和撤回依据</summary>
                  <TraceHistory trace={reentry} unit={unit} />
                </details>
              </div>
            )}
            <div className={`grid gap-3 [&_label]:leading-snug ${isPlan ? "" : "sm:grid-cols-2"}`}>
              {fields.map((field) => {
                const value = values[field];
                const digits = readingDigits(unit, field);
                const error = value === undefined || (isPlan && planTouched && value === null);
                return (
                  <div key={field} className="row-span-2 grid min-w-0 grid-rows-subgrid gap-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 self-end">
                      <Label htmlFor={field}>
                        {labels[field]}（{unit}）
                      </Label>
                      {value != null && digits > 0 && (
                        <span className="text-muted-foreground text-(length:--work-label) tabular-nums">
                          {amount(value, previewUnit)} {previewUnit}
                        </span>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <Input
                        ref={field === fields[0] ? firstReading : undefined}
                        id={field}
                        inputMode={digits ? "decimal" : "numeric"}
                        value={inputs[field]}
                        aria-invalid={error}
                        aria-describedby={error ? `${field}-error` : undefined}
                        disabled={blocked}
                        placeholder={isPlan ? `${range}，${precisionHint(digits)}` : "未填"}
                        required={isPlan}
                        onChange={(event) => {
                          if (isPlan) setPlanTouched(true);
                          setInputs({ ...inputs, [field]: event.target.value });
                        }}
                      />
                      {error && (
                        <p id={`${field}-error`} className="text-destructive text-sm">
                          请输入 {range}，{precisionHint(digits)}。
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
              {!isPlan && (
                <div className="row-span-2 grid min-w-0 grid-rows-subgrid gap-y-1.5 [&_button]:w-full">
                  <Label className="self-end" htmlFor="reading-limited">
                    限电状态
                  </Label>
                  <Choice
                    id="reading-limited"
                    label="限电状态"
                    value={status}
                    options={{ unknown: "未填", true: "限电", false: "未限电" }}
                    change={setStatus}
                    disabled={blocked}
                  />
                </div>
              )}
            </div>
            {!isPlan && (
              <DetailFields inputs={draft} change={setDraft} errors={errors} unit={unit} disabled={blocked} />
            )}
            {!isPlan && !hasValue && (
              <p className="text-muted-foreground text-sm">读数、限电状态或日报明细至少填一项。</p>
            )}
            <div className="space-y-2">
              <Label htmlFor="metering-reason">{action}依据（必填）</Label>
              <Textarea
                id="metering-reason"
                value={reason}
                maxLength={1000}
                required
                disabled={blocked}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {reentry && (
              <Label className="items-start leading-snug">
                <input
                  type="checkbox"
                  disabled={blocked}
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                我已核对 V{reentry.reentryOf} 的撤回依据，确认仅重录该日独立日报。
              </Label>
            )}
            <Failure failure={failure} onRefresh={() => confirmDiscard(refresh)} />
          </form>
        )}
        <DialogFooter>
          {!history && target.version !== null && (
            <Button disabled={busy} variant="ghost" className="sm:mr-auto" onClick={switchPanel}>
              修订记录
            </Button>
          )}
          <Button disabled={busy} variant="outline" onClick={cancel}>
            {history ? "关闭" : "取消"}
          </Button>
          {history && role === "operator" && (
            <Button onClick={switchPanel}>{target.history ? action + name : "返回编辑"}</Button>
          )}
          {!history && (
            <Button form="metering-edit" type="submit" disabled={!canSave}>
              {busy ? "正在保存…" : `保存${action}`}
            </Button>
          )}
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
