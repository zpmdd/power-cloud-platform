import { useId, useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { monthLabel } from "@/lib/power";

import { amount, type Unit } from "../metering/metering";
import type { Reconciliation } from "./grid-reconciliation";
import { LossTrial } from "./grid-reconciliation-losses";
import { PlanTrial } from "./grid-reconciliation-plans";
import {
  assumeDailyOverlap,
  assumeOverlap,
  type Trial,
  type TrialSource,
  trialForMonth,
} from "./grid-reconciliation-trial";

function RateComparison({ trial, unit }: { trial: Trial; unit: Unit }) {
  const { supplied, generation, curtailed, count, difference } = trial;
  function denominator(label: string, row: Trial["supplied"]) {
    if (row.value === null) return `${label}量仅报 ${row.count}/${count} 天，分母未确定。`;
    if (row.denominator === null) return "限电量未报齐，分母未确定。";
    const sum = `${amount(row.value, unit)} ＋ ${amount(curtailed.value, unit)} ＝ ${amount(row.denominator, unit)} ${unit}`;
    return row.denominator === 0 ? `${sum}，分母为零，不计算比率。` : sum;
  }
  return (
    <section className="space-y-2">
      <h4 className="font-medium">限电率试算</h4>
      <p>
        两种口径的分子均取日报限电量
        {curtailed.value === null
          ? `，仅报 ${curtailed.count}/${count} 天，补齐前不计算限电率。`
          : ` ${amount(curtailed.value, unit)} ${unit}。`}
      </p>
      <dl className="grid min-w-0 gap-2 @xl:grid-cols-2">
        {(["上网", "发电"] as const).map((label) => {
          const row = label === "上网" ? supplied : generation;
          return (
            <div key={label} className="bg-muted/50 min-w-0 space-y-1 rounded-md p-3">
              <dt>
                {label}口径 · 分母为{label}量＋限电量
              </dt>
              <dd className="text-lg font-semibold">{row.rate === null ? "—" : `${row.rate}%`}</dd>
              <dd className="text-muted-foreground text-(length:--work-note)">{denominator(label, row)}</dd>
            </div>
          );
        })}
      </dl>
      <p>
        上网口径减发电口径
        {difference === null ? " · 暂不能比较" : ` · ${difference} 个百分点（按未舍入值计算）`}
      </p>
    </section>
  );
}

function LossAssumption({ range, unit }: { range: NonNullable<Trial["range"]>; unit: Unit }) {
  const id = useId();
  const [text, setText] = useState("");
  const result = assumeOverlap(range, text);
  const invalid = !!result?.error;
  return (
    <div className="space-y-2">
      <div className="grid min-w-0 gap-2 @xl:grid-cols-2">
        <p className="bg-muted/50 min-w-0 rounded-md p-3">
          完全不重合
          <strong className="block">
            月合计 {amount(range.separate, unit)} {unit}
          </strong>
        </p>
        <p className="bg-muted/50 min-w-0 rounded-md p-3">
          最大可能重合 {amount(range.upper, unit)} {unit}
          <strong className="block">
            月合计 {amount(range.minimum, unit)} {unit}
          </strong>
        </p>
      </div>
      <div className="grid min-w-0 items-center gap-2 @xl:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <Label htmlFor={id}>按月输入 · 假设重合量（kWh）</Label>
            <span className="text-muted-foreground text-(length:--work-label)" id={`${id}-range`}>
              0 至 {amount(range.upper, "kWh")}，整数
            </span>
          </div>
          <Input
            id={id}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={text}
            onChange={(event) => setText(event.currentTarget.value)}
            aria-invalid={invalid}
            aria-describedby={`${id}-range`}
          />
        </div>
        <div aria-live="polite" className="min-w-0">
          {invalid && <p className="text-destructive">{result.error}</p>}
          {result && !("error" in result) && (
            <p>
              <strong className="block">
                假设月合计 {amount(result.total, unit)} {unit}
              </strong>
              比完全不重合时减少 {amount(result.overlap, unit)} {unit}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function DailyOverlap({ trial, unit }: { trial: Trial; unit: Unit }) {
  const id = useId();
  const [entries, setEntries] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const daily = assumeDailyOverlap(trial, entries);
  const { range } = trial;
  if (!daily || !range) return null;
  return (
    <details className="space-y-2">
      <summary className="cursor-pointer font-medium text-(--series-primary)">
        按日输入 · 查看逐日上限（{unit}）
      </summary>
      {range.sharedDays > 0 ? (
        <p className="text-muted-foreground text-(length:--work-note)">
          与按月试算独立。上限为正的日期须填整数 kWh，无重合填 0，缺项不合计。
        </p>
      ) : (
        <p>各日上限均为 0，无需按日输入。</p>
      )}
      {range.sharedDays > 0 && range.sharedDays < trial.count && (
        <Label>
          <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.currentTarget.checked)} />
          同时显示上限为零的 {trial.count - range.sharedDays} 天
        </Label>
      )}
      <ul className="max-h-80 divide-y overflow-y-auto">
        {daily.rows.map((row) => {
          if (row.upper === 0 && range.sharedDays > 0 && !showAll) return null;
          return (
            <li key={row.date} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="flex flex-wrap gap-x-4">
                <time className="font-medium" dateTime={row.date}>
                  {row.date}
                </time>
                <span>限电量 {amount(row.curtailed, unit)}</span>
                <span>故障损失 {amount(row.fault, unit)}</span>
                <span>
                  上限 {amount(row.upper, unit)} {unit}
                </span>
              </div>
              {row.upper > 0 && (
                <div className="min-w-0">
                  <Label className="flex-wrap">
                    <span className="sr-only">{row.date}</span>
                    假设重合量（kWh）
                    <Input
                      className="w-40"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder={`0 至 ${row.upper}`}
                      value={row.text}
                      aria-invalid={row.invalid}
                      aria-describedby={row.invalid ? `${id}-${row.date}` : undefined}
                      onChange={(event) => setEntries({ ...entries, [row.date]: event.currentTarget.value })}
                    />
                  </Label>
                  {row.invalid && (
                    <p id={`${id}-${row.date}`} className="text-destructive text-(length:--work-note)">
                      请输入 0 至 {row.upper} 的整数 kWh。
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div aria-live="polite" className="flex flex-wrap gap-x-4">
        <span>
          逐日上限合计 {amount(range.upper, unit)} {unit}
        </span>
        {range.sharedDays > 0 && (
          <span>
            有效填写 {daily.filled}/{range.sharedDays} 天
          </span>
        )}
        {daily.sum !== null && (
          <span>
            已填假设重合量合计 {amount(daily.sum, unit)} {unit}
          </span>
        )}
        {daily.total !== null && (
          <strong>
            按日试算月合计 {amount(daily.total, unit)} {unit}
          </strong>
        )}
      </div>
    </details>
  );
}

function LossRange({ trial, unit }: { trial: Trial; unit: Unit }) {
  const { range, curtailed, fault, count } = trial;
  return (
    <section className="space-y-2 border-t pt-3">
      <h4 className="font-medium">日报损失重合范围</h4>
      <p>仅估算同一计量范围内的同日重合。同日不等于同一事件，工单损失不参与试算。</p>
      {range ? (
        <>
          <p>
            月合计 ＝ 限电量 {amount(curtailed.value, unit)} ＋ 故障损失 {amount(fault.value, unit)} − 假设重合量（
            {unit}）。同日报损 {range.sharedDays} 天，上限为每日两项较小值之和。
          </p>
          <LossAssumption range={range} unit={unit} />
          <DailyOverlap trial={trial} unit={unit} />
        </>
      ) : (
        <p className="text-muted-foreground">
          限电量已报 {curtailed.count}/{count} 天，故障损失已报 {fault.count}/{count} 天。补齐前不估算重合范围和月合计。
        </p>
      )}
    </section>
  );
}

export function ReconciliationTrial({
  data,
  snapshot,
  unit,
}: {
  data: TrialSource | Reconciliation;
  snapshot?: string;
  unit: Unit;
}) {
  const trial = trialForMonth(data, snapshot);
  return (
    <>
      {!("error" in trial) && "plans" in data && <PlanTrial trial={trial} plans={data.plans} unit={unit} />}
      {!("error" in trial) && "plans" in data && !!data.ticketCount && <LossTrial data={data} unit={unit} />}
      <details className="border-t px-4 py-3 text-sm leading-6 @xl:px-5">
        <summary className="cursor-pointer font-medium text-(--series-primary)">口径试算 · 限电率与日报损失</summary>
        {"error" in trial ? (
          <p className="text-muted-foreground mt-2">{trial.error}</p>
        ) : (
          <div className="mt-3 min-w-0 space-y-3 [overflow-wrap:anywhere] tabular-nums">
            <p className="text-muted-foreground leading-5 text-(length:--work-note)">
              本站 {monthLabel(trial.month)} · 仅计全月报齐项。试算不作正式口径，不计入实绩，不保存、不导出。
            </p>
            <RateComparison trial={trial} unit={unit} />
            <LossRange trial={trial} unit={unit} />
          </div>
        )}
      </details>
    </>
  );
}
