import { useState } from "react";

import { cn } from "cn";
import { History, PencilLine } from "lucide-react";

import { Button } from "@/components/ui/button";
import { type Day, number } from "@/lib/power";

import { useStation } from "../../_components/scope";
import type { DayView } from "./energy-report";

function scaleStep(peak: number) {
  const raw = Math.max(1, peak / 4);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  return Math.ceil(raw / magnitude) * magnitude;
}

export type DaySelection = {
  date?: string;
  missingDates?: string[];
  planVersion?: number;
};

export function selectedDay(days: Day[], selection: DaySelection, planVersion?: number) {
  // 补录和计划共用刷新入口。只有计划未变且恰好新增一天时，才能从缺报清单定位。
  if (selection.missingDates?.length && selection.planVersion === planVersion) {
    const added = days.filter((day) => selection.missingDates?.includes(day.date));
    if (added.length === 1) return added[0];
  }
  return days.find((day) => day.date === selection.date) ?? days.at(-1);
}

export function GenerationChart({
  days,
  selected,
  selectDate,
  calendar,
  dailyTarget,
  open,
}: {
  days: Day[];
  selected: Day;
  selectDate: (date: string) => void;
  calendar: { date: string; day?: Day }[];
  dailyTarget: number | null;
  open: (day: Day, view: DayView) => void;
}) {
  const { role } = useStation();
  const [hover, setHover] = useState<string>();
  const preview = hover === selected.date ? undefined : days.find((day) => day.date === hover);
  const step = scaleStep(Math.max(dailyTarget ?? 0, ...days.map((day) => day.kwh)));
  const asPercent = (kwh: number) => `${(kwh / (4 * step)) * 100}%`;

  return (
    <section className="panel flex flex-col gap-4 p-4 @xl:px-5 @xl:pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="panel-title">
          每日发电量 <span className="text-muted-foreground ml-1 text-xs font-normal">kWh</span>
        </h2>
        <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-blue-500" />
            实际发电
          </span>
          {days.length < calendar.length && (
            <span className="flex items-center gap-1.5">
              <span className="bg-muted-foreground/50 h-0.5 w-2" />
              缺报
            </span>
          )}
          {dailyTarget !== null && (
            <span className="flex items-center gap-1.5">
              <span className="w-4 border-t-2 border-dashed border-(--series-secondary)" />
              日均计划 {number(dailyTarget)}
            </span>
          )}
        </div>
      </div>
      <div className="text-muted-foreground grid min-h-44 grow grid-cols-[auto_minmax(0,1fr)] gap-2 pt-2 pb-5 text-[0.6875rem] tabular-nums">
        <div className="relative flex flex-col justify-between text-right leading-none">
          {[4, 3, 2, 1, 0].map((tick) => (
            <span key={tick} className="h-0">
              <span className="block -translate-y-1/2">{number(tick * step)}</span>
            </span>
          ))}
        </div>
        <div className="relative isolate flex min-h-36" onPointerLeave={() => setHover(undefined)}>
          {[4, 3, 2, 1, 0].map((tick) => (
            <div
              key={tick}
              style={{ bottom: `${tick * 25}%` }}
              className="pointer-events-none absolute inset-x-0 border-t border-dashed last-of-type:border-solid"
            />
          ))}
          {dailyTarget !== null && (
            <div
              style={{ bottom: asPercent(dailyTarget) }}
              className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-(--series-secondary)"
            />
          )}
          {calendar.map(({ date, day }, i) => {
            const showLabel = i === 0 || i === calendar.length - 1 || ((i + 1) % 5 === 0 && i < calendar.length - 3);
            const label = showLabel && (
              <span className="absolute top-full mt-1.5 text-[0.6875rem]">{date.slice(-2)}</span>
            );
            if (!day)
              return (
                <span
                  key={date}
                  className="relative flex min-w-0 flex-1 items-end justify-center"
                  title={`${date} 缺报`}
                  onPointerEnter={() => setHover(undefined)}
                >
                  <span className="sr-only">{date} 缺报</span>
                  <span className="bg-muted-foreground/50 mb-0.5 h-0.5 w-2/3 max-w-2" />
                  {label}
                </span>
              );
            return (
              <button
                key={day.date}
                type="button"
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse") setHover(day.date);
                }}
                onClick={() => {
                  selectDate(day.date);
                  setHover(undefined);
                }}
                onFocus={() => selectDate(day.date)}
                aria-label={`${day.date} 发电 ${number(day.kwh)} kWh`}
                aria-pressed={day.date === selected.date}
                className="group hover:bg-muted/70 relative flex min-w-0 flex-1 items-end justify-center rounded-sm"
              >
                <span
                  style={day.kwh === 0 ? undefined : { height: asPercent(day.kwh) }}
                  className={cn(
                    "bg-blue-500/80 transition-colors dark:bg-blue-400/75",
                    day.kwh === 0
                      ? "z-20 size-1.5 translate-y-1/2 rounded-full"
                      : "min-h-px w-[66%] max-w-7 rounded-t-[3px]",
                    day.date === selected.date && "bg-blue-700 dark:bg-blue-300",
                  )}
                />
                {label}
              </button>
            );
          })}
          {preview && (
            <span
              aria-hidden="true"
              className={cn(
                "bg-popover text-popover-foreground pointer-events-none absolute top-0 z-30 flex max-w-full flex-wrap items-baseline gap-x-2 rounded-md border px-2 py-1 text-xs shadow-sm",
                Number(preview.date.slice(-2)) <= calendar.length / 2 ? "right-0" : "left-0",
              )}
            >
              <span>预览 {preview.date.slice(5).replace("-", "/")}</span>
              <strong>{number(preview.kwh)} kWh</strong>
              <span>V{preview.version}</span>
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 border-t pt-2.5 text-xs">
        <span className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
          <span className="text-muted-foreground font-medium">已选 {selected.date.slice(5).replace("-", "/")}</span>
          <strong className="text-sm font-semibold">{number(selected.kwh)} kWh</strong>
          <span className="text-muted-foreground">V{selected.version}</span>
        </span>
        <div className="flex items-center">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`已选 ${selected.date} 修订记录`}
            onClick={() => open(selected, "history")}
          >
            <History />
            记录
          </Button>
          {role === "operator" && (
            <Button
              variant="ghost"
              className="text-(--series-primary)"
              size="sm"
              aria-label={`已选 ${selected.date} 修订日报`}
              onClick={() => open(selected, "edit")}
            >
              <PencilLine />
              修订日报
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
