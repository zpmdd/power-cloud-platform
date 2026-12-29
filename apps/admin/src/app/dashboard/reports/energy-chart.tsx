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
    <div className="min-w-0 border-t [&>figure]:rounded-none [&>figure]:border-0">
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
