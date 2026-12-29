import { cn } from "cn";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChartNoAxesCombined,
  CircleAlert,
  CircleCheck,
  Gauge,
  Target,
  Zap,
} from "lucide-react";

import { type Day, type Energy, number, reconcile, signed } from "@/lib/power";

import type { DayView } from "./energy-report";
import { GenerationChart } from "./generation-chart";

export function EnergyOverview({
  energy,
  selected,
  selectDate,
  open,
}: {
  energy: Energy;
  selected: Day | undefined;
  selectDate: (date: string) => void;
  open: (day: Day, view: DayView) => void;
}) {
  const { daysInMonth, sum, difference, rate, delta, dailyTarget, revised } = reconcile(energy);
  const hasRecords = energy.days.length > 0;
  const comparable = energy.hasPlan && hasRecords;
  const complete = energy.days.length === daysInMonth;
  const matches = difference === 0;
  const State = matches ? CircleCheck : CircleAlert;
  const Delta = delta < 0 ? ArrowDownRight : ArrowUpRight;
  const matchLabel = complete ? "核对一致" : "已报记录合计一致";
  const summary = [
    {
      label: "实际发电量",
      value: hasRecords ? number(energy.actualKwh) : null,
      icon: Zap,
      tone: "text-(--series-primary)",
    },
    { label: "月发电计划", value: energy.hasPlan ? number(energy.planKwh) : null, icon: Target },
    { label: "计划完成率", value: comparable && rate !== null ? rate.toFixed(2) : null, icon: Gauge, unit: "%" },
    {
      label: "较计划差额",
      value: comparable ? signed(delta) : null,
      icon: comparable && delta !== 0 ? Delta : ChartNoAxesCombined,
    },
  ];
  const readings = new Map(energy.days.map((day) => [day.date, day]));
  const calendar = Array.from({ length: daysInMonth }, (_, i) => {
    const date = `${energy.month}-${String(i + 1).padStart(2, "0")}`;
    return { date, day: readings.get(date) };
  });
  return (
    <>
      <section
        data-energy-metrics=""
        aria-label="月度发电指标"
        className="panel grid grid-cols-2 overflow-hidden @4xl:grid-cols-4"
      >
        {summary.map(({ label, value, icon: Icon, tone = "", unit = "kWh" }) => (
          <div
            key={label}
            className="flex min-w-0 flex-col gap-2 p-4 not-last:border-r @max-4xl:nth-[-n+2]:border-b @max-4xl:nth-[2]:border-r-0 @xl:px-5"
          >
            <div className="text-muted-foreground flex items-center gap-2 text-[0.8125rem] font-medium">
              <Icon className={cn("size-4", tone)} />
              {label}
            </div>
            <div className="flex flex-wrap items-baseline gap-x-1.5">
              <span
                className={cn(
                  "max-w-full text-[clamp(1.125rem,2.1cqi,1.75rem)] leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] tabular-nums",
                  tone,
                )}
              >
                {value ?? "—"}
              </span>
              {value !== null && <span className="text-muted-foreground text-xs">{unit}</span>}
            </div>
          </div>
        ))}
      </section>
      {selected && (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-stretch gap-4 @[880px]:grid-cols-[minmax(0,1fr)_minmax(16rem,27%)]">
          <GenerationChart
            days={energy.days}
            selected={selected}
            selectDate={selectDate}
            calendar={calendar}
            dailyTarget={energy.hasPlan ? dailyTarget : null}
            open={open}
          />
          <section className="panel flex flex-col gap-4 p-4 @xl:p-5">
            <div className="flex items-center justify-between">
              <h2 className="panel-title">日报与月报核对</h2>
              <span className="text-muted-foreground text-xs">kWh</span>
            </div>
            <div
              className={
                matches
                  ? "flex items-center gap-2 text-sm font-semibold text-(--series-secondary)"
                  : "text-destructive flex items-center gap-2 text-sm font-semibold"
              }
            >
              <State className="size-5" />
              {matches ? matchLabel : "汇总有差异"}
            </div>
            <dl className="space-y-3 text-[0.8125rem]">
              {[
                ["已报合计", number(sum)],
                ["月报实绩", number(energy.actualKwh)],
                ["对账差额", signed(difference)],
              ].map(([name, value]) => (
                <div key={name} className="flex flex-wrap justify-between gap-x-2 last:border-t last:pt-3">
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd className="font-medium tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-auto space-y-2 pt-2">
              <div className="text-muted-foreground flex flex-wrap justify-between gap-2 text-xs tabular-nums">
                <span>
                  已报 {energy.days.length} / {daysInMonth} 天
                </span>
                <span>已修订 {revised} 天</span>
              </div>
              <div className="flex h-3 gap-0.5" aria-hidden>
                {calendar.map(({ date, day }) => {
                  if (!day) return <span key={date} className="bg-muted flex-1 rounded-xs" />;
                  return (
                    <span
                      key={date}
                      className={
                        day.version > 1
                          ? "flex-1 rounded-xs bg-(--series-primary)"
                          : "flex-1 rounded-xs bg-(--series-secondary)/55"
                      }
                    />
                  );
                })}
              </div>
              {!complete && (
                <p className="text-muted-foreground text-xs leading-relaxed">
                  尚缺 {daysInMonth - energy.days.length} 天，实绩仅含已报日期。
                  {energy.hasPlan && "较计划差额按整月发电计划计算。"}
                </p>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
