import type { ComponentProps, ReactNode } from "react";

import { Info } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { StatisticsChart } from "../_components/statistics-chart";
import { decimal, type Unit } from "../metering/metering";
import type { Quantities } from "./report";

type ChartProps = Pick<ComponentProps<typeof StatisticsChart>, "title" | "kind" | "series" | "data"> & { unit: Unit };

// 图表接收原始 kWh，沿用明细的十进制换算，未报项仍留空。
export function EnergyChart({ unit, data, ...props }: ChartProps) {
  const readings =
    unit === "kWh"
      ? data
      : data.map(({ label, values }) => ({
          label,
          values: values.map((value) => (value === null ? null : Number(decimal(value, unit)))),
        }));
  return (
    <div className="min-w-0 border-t [&>figure]:rounded-none [&>figure]:border-0 [&>figure]:py-2.5">
      <StatisticsChart {...props} unit={unit} data={readings} />
    </div>
  );
}

export function gridPoint(month: string, supplied: Quantities & { deviationKwh: number | null }, received: Quantities) {
  return {
    label: `${Number(month.slice(5))} 月`,
    values: [supplied.actualKwh, supplied.planKwh, received.actualKwh, supplied.deviationKwh],
  };
}

export function GridChart({ data, unit }: Pick<ChartProps, "data" | "unit">) {
  return (
    <EnergyChart
      title="逐月上网与下网"
      unit={unit}
      data={data}
      kind="bar"
      series={["上网电量", "上网计划", "下网电量", "上网偏差"]}
    />
  );
}

type ReportMetric = { name: string; value: string; note?: string; primary?: boolean };

export function ReportMetrics({ items }: { items: ReportMetric[] }) {
  return (
    <dl className="bg-border grid grid-cols-1 gap-px border-t tabular-nums @[320px]:grid-cols-2 @[880px]:grid-cols-4">
      {items.map(({ name, value, note, primary }) => (
        <div
          key={name}
          className="bg-card flex min-w-0 flex-col gap-1 px-[clamp(12px,1.5cqi,24px)] py-2.5 leading-snug wrap-anywhere"
        >
          <dt className="text-muted-foreground font-medium text-(length:--work-body)">{name}</dt>
          <dd
            data-primary={primary && value !== "—"}
            className="text-[clamp(1.125rem,2.25cqi,1.625rem)] leading-tight font-semibold tracking-tight data-[primary=true]:text-(--series-primary)"
          >
            {value}
          </dd>
          {note && <dd className="text-(--axis-ink) text-(length:--work-label)">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function ReportBasis({ children, label = "统计口径" }: { children: ReactNode; label?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="text-(--series-primary)">
          <Info aria-hidden />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="max-h-(--radix-popover-content-available-height) w-[26rem] max-w-[calc(100vw-1.5rem)] overflow-y-auto p-4 leading-relaxed wrap-anywhere text-(length:--work-body)"
        aria-label={label}
      >
        <h3 className="font-semibold">{label}</h3>
        {children}
      </PopoverContent>
    </Popover>
  );
}
