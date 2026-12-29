import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { amount, type Unit } from "../metering/metering";
import type { Reconciliation } from "./grid-reconciliation";
import { assumeCurtailment, planProgress, type Trial } from "./grid-reconciliation-trial";
import { gridKwhSum } from "./report";

type Plan = Reconciliation["plans"][number];

export function planBasis(row: Plan) {
  if (!row.available) return "计划未核";
  if (row.planKwh === null) return "当前未填";
  if (row.firstVersion === undefined) return "本段首版不可核（服务未提供首版号）";
  if (row.firstVersion === null) return "本段首版不可核";
  return row.version === row.firstVersion ? "当前即本段首版" : `本段首版 V${row.firstVersion}`;
}

function Completion({ row, days, unit }: { row: Plan; days: number; unit: Unit }) {
  function comparison(plan: number | null) {
    if (plan === null) return planBasis(row);
    if (!plan) return "零计划，暂不计算";
    const result = planProgress(row.actualKwh, plan, row.count === days);
    if (!result) return "实绩未报";
    const gap = amount(Math.abs(result.delta), unit);
    if (result.reached === null) return `${result.rate}% · 仅为已报进度，补齐前不判达标`;
    let note = result.reached ? `超出 ${gap} ${unit}` : `还差 ${gap} ${unit}`;
    if (!result.delta) note = "实绩与计划相同";
    return `${result.rate}% · ${note}`;
  }
  return (
    <section className="bg-muted/50 min-w-0 space-y-2 rounded-md p-3">
      <h4 className="font-medium">
        {row.name} · 已报 {row.count}/{days} 天
      </h4>
      <p className="text-muted-foreground text-(length:--work-note)">
        已报合计 {row.actualKwh === null ? "未报" : `${amount(row.actualKwh, unit)} ${unit}`}
      </p>
      <dl className="space-y-2">
        <div>
          <dt>
            {row.planKwh === null ? "当前计划" : `当前 V${row.version} · ${amount(row.planKwh, unit)} ${unit}`}
            {row.firstVersion != null && row.version === row.firstVersion && "（本段首版）"}
          </dt>
          <dd className="font-medium">{comparison(row.planKwh)}</dd>
        </div>
        {row.planKwh !== null && (row.firstVersion == null || row.version !== row.firstVersion) && (
          <div className="border-t pt-2">
            {row.firstKwh == null ? (
              <dt className="text-muted-foreground">{planBasis(row)}，暂不对比。</dt>
            ) : (
              <>
                <dt>
                  {planBasis(row)} · {amount(row.firstKwh, unit)} {unit}
                </dt>
                <dd className="font-medium">{comparison(row.firstKwh)}</dd>
              </>
            )}
          </div>
        )}
      </dl>
    </section>
  );
}

function Curtailment({ trial, plan, unit }: { trial: Trial; plan: number | null; unit: Unit }) {
  const [text, setText] = useState("");
  const id = useId();
  const limit = trial.curtailed.value;
  const actual = trial.supplied.value;
  const result = assumeCurtailment(trial, plan, text);
  if (actual === null || plan === null || plan <= 0 || limit === null)
    return <p className="text-muted-foreground">全月上网量、限电量均报齐且上网计划为正时，可试算限电调整。</p>;
  if (limit === 0) return <p className="text-muted-foreground">本月实报限电量为零，调整前后相同。</p>;

  return (
    <section className="space-y-2 border-t pt-3">
      <h4 className="font-medium">限电对上网完成率的影响</h4>
      <p>按当前上网计划试算，限电与上网须同一计量范围。</p>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <Label htmlFor={id}>假设可认定的限电量（kWh）</Label>
        <span className="text-muted-foreground text-(length:--work-label)" id={`${id}-help`}>
          0 至 {amount(limit, "kWh")}，整数
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          className="max-w-52"
          inputMode="numeric"
          autoComplete="off"
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
          aria-invalid={!!result?.error}
          aria-describedby={`${id}-help`}
        />
        <Button size="sm" variant="outline" onClick={() => setText(String(limit))}>
          按全额试算
        </Button>
        <Button size="sm" variant="ghost" disabled={!text} onClick={() => setText("")}>
          清空假设
        </Button>
      </div>
      <div aria-live="polite">
        {result?.error && <p className="text-destructive">{result.error}</p>}
        {result && !("error" in result) && (
          <dl className="grid gap-2 @2xl:grid-cols-3">
            {(
              [
                ["保持原值", actual, plan, result.unchanged],
                ["仅加回上网量", gridKwhSum([actual, result.value]), plan, result.added],
                ["仅扣减计划", actual, plan - result.value, result.deducted],
              ] as const
            ).map(([title, numerator, denominator, value]) => (
              <div key={title} className="bg-muted/50 min-w-0 rounded-md p-3">
                <dt>{title}</dt>
                <dd className="font-semibold">{value === null ? "分母非正，暂不计算" : `${value}%`}</dd>
                <dd className="text-muted-foreground text-(length:--work-note)">
                  {amount(numerator, unit)} ÷ {amount(denominator, unit)}（{unit}）
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}

export function PlanTrial({ trial, plans, unit }: { trial: Trial; plans: Plan[]; unit: Unit }) {
  const supplied = plans.find((row) => row.kind === "export");
  return (
    <details className="border-t px-4 py-3 text-sm leading-6 @xl:px-5">
      <summary className="cursor-pointer font-medium text-(--series-primary)">计划试算 · 首版对照与限电调整</summary>
      <div className="mt-3 min-w-0 space-y-3 [overflow-wrap:anywhere] tabular-nums">
        <p className="text-muted-foreground leading-5 text-(length:--work-note)">
          按实报原值判断达标。试算不改变月报或考核，不保存、不导出。
        </p>
        <div className="grid gap-3 @xl:grid-cols-2">
          {plans.map((row) => (
            <Completion key={row.kind} row={row} days={trial.count} unit={unit} />
          ))}
        </div>
        {supplied && <Curtailment trial={trial} plan={supplied.planKwh} unit={unit} />}
      </div>
    </details>
  );
}
