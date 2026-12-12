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
import { jsonRequest, stationPath } from "@/lib/api";
import { type Role, roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { Choice } from "./controls";
import {
  amount,
  dailyFields,
  decimal,
  type Field,
  flag,
  labels,
  parseReading,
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

function display(key: keyof ChangedValues, values: ChangedValues | null, unit: Unit) {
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
              {roles[entry.role].name} · {timestamp(entry.at)}
            </div>
            {(Object.keys(entry.after) as (keyof ChangedValues)[])
              .filter((key) => (entry.before?.[key] ?? null) !== entry.after[key])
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
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{entry.reason}</p>
          </li>
        ))}
    </ol>
  );
}

export function ReadingDialog({
  target,
  unit,
  close,
  refresh,
}: {
  target: Target;
  unit: Unit;
  close: () => void;
  refresh: () => void;
}) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  const isPlan = target.kind === "plans";
  const fields: readonly Field[] = isPlan ? ["kwh"] : dailyFields;
  const path = stationPath(station.id, `metering/${target.kind}/${target.period}`);
  const [history, setHistory] = useState(target.history);
  const [reason, setReason] = useState("");
  const [status, setStatus] = useState(String(target.values.limited ?? "unknown"));
  const [inputs, setInputs] = useState(() =>
    Object.fromEntries(fields.map((field) => [field, decimal(target.values[field] ?? null, unit)])),
  );
  const values: Values = {};
  let invalid = false;
  for (const field of fields) {
    values[field] = parseReading(inputs[field], unit);
    if (values[field] === undefined) invalid = true;
  }
  if (!isPlan) values.limited = status === "unknown" ? null : status === "true";
  const hasValue = Object.values(values).some((value) => value != null);
  const changed = (Object.keys(values) as (keyof Values)[]).some(
    (field) => values[field] !== (target.values[field] ?? null),
  );
  const canSave =
    role === "operator" && !busy && !failure?.conflict && reason.trim() && !invalid && changed && hasValue;
  const name = isPlan ? "上网计划" : "电量日报";
  const action = target.version === null ? "新增" : "修订";
  const hint = unit === "万 kWh" ? "0 至 100000，最多四位小数" : "0 至 1000000000 的整数";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent showCloseButton={!busy} className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{history ? `${name}记录` : action + name}</DialogTitle>
          <DialogDescription>
            {station.name} · {target.period} · {unit} {target.version && ` · V${target.version}`}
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
                (signal) =>
                  jsonRequest(role, path, signal, {
                    method: target.version === null ? "POST" : "PUT",
                    body: { ...values, version: target.version ?? 0, reason: reason.trim() },
                  }),
                () => {
                  toast.success(`${target.period} ${name}已${action}`);
                  refresh();
                },
              );
            }}
          >
            <p className="text-muted-foreground text-xs">
              请输入{hint}。{!isPlan && "留空表示缺报，填 0 表示实报为零。发电量请在原生产日报中修订。"}
            </p>
            <div className={`grid gap-3 ${isPlan ? "" : "sm:grid-cols-2"}`}>
              {fields.map((field) => {
                const value = values[field];
                const error = value === undefined || (isPlan && value === null);
                return (
                  <div key={field} className="space-y-1.5">
                    <Label htmlFor={field}>
                      {labels[field]}（{unit}）
                    </Label>
                    <Input
                      id={field}
                      inputMode={unit === "万 kWh" ? "decimal" : "numeric"}
                      value={inputs[field]}
                      aria-invalid={error}
                      disabled={busy}
                      placeholder={isPlan ? "输入计划电量" : "未填"}
                      required={isPlan}
                      onChange={(event) => setInputs({ ...inputs, [field]: event.target.value })}
                    />
                    {error && <p className="text-destructive text-xs">请输入{hint}</p>}
                    {!error && value !== null && unit === "万 kWh" && (
                      <p className="text-muted-foreground text-xs tabular-nums">{amount(value ?? null, "kWh")} kWh</p>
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
            {!isPlan && !hasValue && <p className="text-muted-foreground text-xs">请至少填写一项读数或限电状态。</p>}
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
