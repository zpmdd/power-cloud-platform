import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { detailKeys, detailLabel, detailText } from "./daily-details";
import { type DailyTrace, useDailyTrace } from "./daily-trace";
import { amount, dailyFields, flag, labels, type Reading, type Unit, type Values } from "./metering";

export function IndependentValues({ values, unit }: { values: Values; unit: Unit }) {
  const details = detailKeys.filter((key) => values.details?.[key] != null);
  const lines = [
    ...dailyFields.map((key) => [`${labels[key]}（${unit}）`, amount(values[key] ?? null, unit)]),
    [labels.limited, flag(values.limited ?? null)],
    ...details.map((key) => [detailLabel(key, unit), detailText(values.details, key, unit)]),
  ];
  return (
    <dl className="grid gap-2 rounded-lg border p-3 text-sm sm:grid-cols-2">
      {lines.map(([key, value]) => (
        <div key={key} className="min-w-0">
          <dt className="text-muted-foreground text-xs">{key}</dt>
          <dd className="wrap-anywhere whitespace-pre-wrap tabular-nums">{value}</dd>
        </div>
      ))}
      {!details.length && (
        <div>
          <dt className="text-muted-foreground text-xs">日报明细</dt>
          <dd>未填</dd>
        </div>
      )}
    </dl>
  );
}

export function GenerationKept({ day, unit }: { day?: Reading; unit: Unit }) {
  return (
    <p className="text-sm">
      同日发电日报保持不变 ·{" "}
      {day?.generationVersion == null
        ? "未填"
        : `V${day.generationVersion} · ${amount(day.generationKwh, unit)} ${unit}`}
    </p>
  );
}

function Basis({ entry }: { entry: DailyTrace["versions"][number] | DailyTrace["events"][number] }) {
  return (
    <p className="text-muted-foreground text-xs wrap-anywhere whitespace-pre-wrap">
      {entry.role ? roles[entry.role]?.name : "未记录岗位"} · {entry.at ? timestamp(entry.at) : "未记录时间"} ·{" "}
      {entry.reason || "未记录依据"}
    </p>
  );
}

export function TraceHistory({ trace, unit }: { trace: DailyTrace; unit: Unit }) {
  if (!trace.latestVersion && !trace.versions.length && !trace.events.length) return <p>该日从未填报独立日报。</p>;
  const withdrawals = new Map(
    trace.events.filter((event) => event.action === "withdraw").map((event) => [event.version, event]),
  );
  const reentries = new Map(
    trace.events.filter((event) => event.action === "reentry").map((event) => [event.version, event]),
  );
  const singleFirst =
    trace.events.length === 0 &&
    trace.versions.length === 1 &&
    trace.versions[0].version === 1 &&
    trace.latestVersion === 1 &&
    trace.activeVersion === trace.latestVersion &&
    trace.firstVersion === trace.activeVersion;
  return (
    <section className="space-y-2 text-sm">
      {!singleFirst && (
        <p>
          原末版 V{trace.latestVersion} · {trace.activeVersion === null ? "当前未填" : `当前 V${trace.activeVersion}`}
          {trace.firstVersion !== null && ` · 本段首版 V${trace.firstVersion}`}
        </p>
      )}
      {!trace.manualHistoryVerified && <p>人工首录或历版依据不完整，仅供查阅。</p>}
      {trace.versions
        .slice()
        .reverse()
        .map((row) => {
          const withdrawal = withdrawals.get(row.version);
          const reentry = reentries.get(row.version);
          const label = row.version === 1 ? "首版" : "修订";
          const action = reentry ? `重录（承接 V${reentry.reentryOf} 撤回）` : label;
          return (
            <details key={row.version} className="space-y-2 rounded-lg border p-3">
              <summary className="cursor-pointer font-medium">
                {singleFirst ? `当前 V${row.version} · 本段首版` : `V${row.version} · ${action}`}
                {withdrawal && " · 已撤回"}
              </summary>
              {reentry && <p>重录前未填，重录后为 V{row.version}。</p>}
              <Basis entry={row} />
              {withdrawal && <p>撤回前的独立日值与明细</p>}
              <IndependentValues values={row.values} unit={unit} />
              {withdrawal && (
                <div className="space-y-1">
                  <p>撤回 V{row.version} 后独立日报未填，原版保留。</p>
                  <Basis entry={withdrawal} />
                </div>
              )}
            </details>
          );
        })}
    </section>
  );
}

function OriginalHistory({ date, unit }: { date: string; unit: Unit }) {
  const result = useDailyTrace(date);
  if (result.legacy) return <p>当前服务不提供原日留痕，请在已有日报中查看修订记录。</p>;
  return result.trace ? <TraceHistory trace={result.trace} unit={unit} /> : <Pending {...result} />;
}

export function DailyHistoryButton({
  startDate,
  endDate,
  initial,
  unit,
}: {
  startDate: string;
  endDate: string;
  initial?: string;
  unit: Unit;
}) {
  const { station } = useStation();
  const [day, setDay] = useState<string | undefined>(undefined);
  return (
    <Dialog open={day !== undefined} onOpenChange={(open) => setDay(open ? (initial ?? endDate) : undefined)}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          按日查留痕
        </Button>
      </DialogTrigger>
      <DialogContent className="wrap-anywhere sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>独立日报原日留痕</DialogTitle>
          <DialogDescription className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span>{station.name}</span>
            <span>站号 {station.id}</span>
            {startDate !== endDate && (
              <span className="tabular-nums">
                <span className="whitespace-nowrap">{startDate}</span> 至{" "}
                <span className="whitespace-nowrap">{endDate}</span>
              </span>
            )}
            <span>东八区 · 不受限电条件影响</span>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="independent-history-day">日报原日期</Label>
          <Input
            id="independent-history-day"
            type="date"
            min={startDate}
            max={endDate}
            value={day ?? ""}
            onChange={(event) => setDay(event.target.value)}
          />
        </div>
        {day && day.length === 10 && day >= startDate && day <= endDate ? (
          <OriginalHistory date={day} unit={unit} />
        ) : (
          <p>{startDate === endDate ? `请选择原日期 ${startDate}。` : "请在查询区间内选择原日期。"}</p>
        )}
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}
