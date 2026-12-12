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

export function EnergyOverview({ energy, open }: { energy: Energy; open: (day: Day, view: DayView) => void }) {
  const { daysInMonth, sum, difference, rate, delta, dailyTarget, revised } = reconcile(energy);
  const complete = energy.days.length === daysInMonth;
  const matches = difference === 0 && complete;
  const State = matches ? CircleCheck : CircleAlert;
  const Delta = delta < 0 ? ArrowDownRight : ArrowUpRight;
  const result = matches ? "核对一致" : "汇总有差异";
  const summary = [
    { label: "实际发电量", value: number(energy.actualKwh), icon: Zap, tone: "text-(--series-primary)" },
    { label: "月发电计划", value: number(energy.planKwh), icon: Target },
    { label: "计划完成率", value: rate === null ? "—" : rate.toFixed(2), icon: Gauge, unit: "%" },
    { label: "较计划差额", value: signed(delta), icon: delta === 0 ? ChartNoAxesCombined : Delta },
  ];
  return (
    <>
      <section aria-label="月度发电指标" className="panel grid grid-cols-2 overflow-hidden @4xl:grid-cols-4">
        {summary.map(({ label, value, icon: Icon, tone = "", unit = "kWh" }) => (
          <div
            key={label}
            className="flex min-w-0 flex-col gap-2 p-4 not-last:border-r @max-4xl:nth-[-n+2]:border-b @max-4xl:nth-[2]:border-r-0 @xl:px-5"
          >
            <div className="text-muted-foreground flex items-center gap-2 text-[0.8125rem]">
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
                {value}
              </span>
              <span className="text-muted-foreground text-xs">{unit}</span>
            </div>
          </div>
        ))}
      </section>
      <div className="grid items-stretch gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(16rem,27%)]">
        <GenerationChart energy={energy} dailyTarget={dailyTarget} open={open} />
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
            {!complete ? "日报天数不足" : result}
          </div>
          <dl className="space-y-3 text-[0.8125rem]">
            {[
              ["日报合计", number(sum)],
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
                日报 {energy.days.length} / {daysInMonth} 天
              </span>
              <span>已修订 {revised} 天</span>
            </div>
            <div className="flex h-3 gap-0.5" aria-hidden>
              {Array.from({ length: daysInMonth }, (_, i) => {
                const date = `${energy.month}-${String(i + 1).padStart(2, "0")}`;
                const day = energy.days.find((item) => item.date === date);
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
          </div>
        </section>
      </div>
    </>
  );
}
