import { useState } from "react";

import { ArrowRight, History } from "lucide-react";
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
import { stationOptions } from "@/lib/station-options";

import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { Choice } from "./controls";
import { DetailFields, detailInputs, detailKeys, detailLabel, detailPatch, detailText } from "./daily-details";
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
  return amount(values?.[key] ?? null, unit);
}

function Changes({ path, unit }: { path: string; unit: Unit }) {
  const { role } = useStation();
  const result = useResource<Change[]>(role, `${path}/history`);
  if (!result.data) return <Pending {...result} />;
  return <ChangeList changes={result.data} unit={unit} />;
}

export function ChangeList({ changes, unit }: { changes: Change[]; unit: Unit }) {
  if (!changes.length) return <Empty>暂无修订记录</Empty>;
  return (
    <ol className="divide-y">
      {changes
        .slice()
        .reverse()
        .map((entry) => (
          <li key={entry.version} className="space-y-2 py-3 first:pt-0">
            <div className="text-muted-foreground flex flex-wrap items-baseline gap-2 text-xs">
              <strong className="text-sm text-(--series-primary)">
                V{entry.version} · {entry.before ? "修订" : "新增"}
              </strong>
              {roles[entry.role].name}
              {entry.at && ` · ${timestamp(entry.at)}`}
            </div>
            {(Object.keys(entry.after) as (keyof ChangedValues)[])
              .filter(
                (key): key is ReadingKey => key !== "details" && (entry.before?.[key] ?? null) !== entry.after[key],
              )
              .map((key) => (
                <div key={key} className="flex flex-wrap items-center gap-x-2 text-[0.8125rem] tabular-nums">
                  <span className="text-muted-foreground mr-auto">
                    {key === "generationKwh" ? "发电量" : labels[key]}
                  </span>
                  {display(key, entry.before, unit)}
                  <ArrowRight className="text-muted-foreground size-3.5" />
                  {display(key, entry.after, unit)}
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

export function ReadingDialog({
  target,
  availableDates,
  unit,
  close,
  refresh,
}: {
  target: Target;
  availableDates?: string[];
  unit: Unit;
  close: () => void;
  refresh: () => void;
}) {
  const { station, stations, role } = useStation();
  const { busy, failure, execute } = useOperation();
  const isPlan = target.kind === "plans";
  const fields: readonly Field[] = isPlan ? ["kwh"] : dailyFields;
  const [period, setPeriod] = useState(target.period);
  const path = stationPath(station.id, `metering/${target.kind}/${period}`);
  const [draft, setDraft] = useState(() => detailInputs(target.values.details, unit));
  const { patch, errors } = detailPatch(draft, target.values.details, unit);
  const changedDetails = !isPlan && Object.keys(patch).length > 0;
  const [history, setHistory] = useState(target.history);
  const [reason, setReason] = useState("");
  const [status, setStatus] = useState(String(target.values.limited ?? "unknown"));
  const [inputs, setInputs] = useState(() =>
    Object.fromEntries(fields.map((field) => [field, decimal(target.values[field] ?? null, unit)])),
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
    (!isPlan && detailKeys.some((key) => (key in patch ? patch[key] : target.values.details?.[key]) != null));
  const changed =
    changedDetails ||
    (Object.keys(values) as (keyof Values)[]).some((field) => values[field] !== (target.values[field] ?? null));
  useScopeChangeNotice(!isPlan && (busy || invalid || changed || reason) ? "请先保存或取消当前日报。" : undefined, {
    month: true,
    navigation: true,
  });
  const canSave =
    role === "operator" && !busy && !failure?.conflict && reason.trim() && !invalid && changed && hasValue;
  const name = isPlan ? "上网计划" : "生产日报";
  const action = target.version === null ? "新增" : "修订";
  const range = unit === "万 kWh" ? "0 至 100000" : "0 至 1000000000";
  const hint = precisionHint(readingDigits(unit));
  const previewUnit = unit === "万 kWh" ? "kWh" : "万 kWh";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className={`max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto ${isPlan ? "sm:max-w-lg" : "sm:max-w-3xl"}`}
      >
        <DialogHeader>
          <DialogTitle>{history ? `${name}记录` : action + name}</DialogTitle>
          <DialogDescription>
            {stationOptions(stations).label(station)} · {period} · {unit} {target.version && ` · V${target.version}`}
          </DialogDescription>
        </DialogHeader>
        {history ? (
          <Changes path={path} unit={unit} />
        ) : (
          <form
            id="metering-edit"
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSave) return;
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
                  refresh();
                },
              );
            }}
          >
            {availableDates && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                填报日期
                <Choice
                  label="填报日期"
                  value={period}
                  options={Object.fromEntries(availableDates.map((date) => [date, date]))}
                  change={setPeriod}
                  disabled={busy}
                />
                <span className="text-muted-foreground text-xs">仅列查询期间未填独立日报的日期。</span>
              </div>
            )}
            <p className="text-muted-foreground text-xs">
              电量范围为 {range} {unit}。
              {isPlan
                ? `计划电量${hint}。`
                : `上网和下网电量${precisionHint(readingDigits(unit, "exportKwh"))}，其他电量${hint}。留空表示缺报，填 0 表示实报为零。仅保存独立日报，日发电量请在发电日报中填报或修订。`}
            </p>
            <div className={`grid gap-3 ${isPlan ? "" : "sm:grid-cols-2"}`}>
              {fields.map((field) => {
                const value = values[field];
                const digits = readingDigits(unit, field);
                const error = value === undefined || (isPlan && value === null);
                return (
                  <div key={field} className="space-y-1.5">
                    <Label htmlFor={field}>
                      {labels[field]}（{unit}）
                    </Label>
                    <Input
                      id={field}
                      inputMode={digits ? "decimal" : "numeric"}
                      value={inputs[field]}
                      aria-invalid={error}
                      disabled={busy}
                      placeholder={isPlan ? "输入计划电量" : "未填"}
                      required={isPlan}
                      onChange={(event) => setInputs({ ...inputs, [field]: event.target.value })}
                    />
                    {error && (
                      <p className="text-destructive text-xs">
                        请输入 {range}，{precisionHint(digits)}。
                      </p>
                    )}
                    {value != null && digits > 0 && (
                      <p className="text-muted-foreground text-xs tabular-nums">
                        {amount(value, previewUnit)} {previewUnit}
                      </p>
                    )}
                  </div>
                );
              })}
              {!isPlan && (
                <div className="space-y-1.5">
                  <span className="block text-sm font-medium">限电状态</span>
                  <Choice
                    label="限电状态"
                    value={status}
                    options={{ unknown: "未填", true: "限电", false: "未限电" }}
                    change={setStatus}
                    disabled={busy}
                  />
                </div>
              )}
            </div>
            {!isPlan && <DetailFields inputs={draft} change={setDraft} errors={errors} unit={unit} disabled={busy} />}
            {!isPlan && !hasValue && (
              <p className="text-muted-foreground text-xs">请至少填写一项读数、限电状态或日报明细。</p>
            )}
            <div className="space-y-2">
              <Label htmlFor="metering-reason">{action}依据</Label>
              <Textarea
                id="metering-reason"
                value={reason}
                maxLength={1000}
                required
                disabled={busy}
                placeholder="填写核对依据和说明"
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <Failure failure={failure} onRefresh={refresh} />
          </form>
        )}
        <DialogFooter>
          {!history && target.version !== null && (
            <Button disabled={busy} variant="ghost" className="sm:mr-auto" onClick={() => setHistory(true)}>
              <History />
              修订记录
            </Button>
          )}
          <Button disabled={busy} variant="outline" onClick={close}>
            {history ? "关闭" : "取消"}
          </Button>
          {history && role === "operator" && (
            <Button onClick={() => setHistory(false)}>{target.history ? action + name : "返回编辑"}</Button>
          )}
          {!history && (
            <Button form="metering-edit" type="submit" disabled={!canSave}>
              {busy ? "正在保存…" : `保存${action}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
