import { type KeyboardEvent, useState } from "react";

import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { type Day, number } from "@/lib/power";

import { useStation } from "../../_components/scope";
import type { DayView } from "./energy-report";

function scaleStep(peak: number) {
  const raw = Math.max(1, peak / 4);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  return Math.ceil(raw / magnitude) * magnitude;
}

export function selectedDay(days: Day[], date?: string) {
  return days.find((day) => day.date === date) ?? days.at(-1);
}

function moveDay(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const buttons = Array.from(event.currentTarget.parentElement?.querySelectorAll("button") ?? []);
  const index = buttons.indexOf(event.currentTarget);
  const last = buttons.length - 1;
  const targets: Record<string, number> = {
    ArrowLeft: index - 1,
    ArrowUp: index - 1,
    ArrowRight: index + 1,
    ArrowDown: index + 1,
    Home: 0,
    End: last,
  };
  if (!Object.hasOwn(targets, event.key)) return;
  event.preventDefault();
  buttons[Math.max(0, Math.min(last, targets[event.key]))]?.focus();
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
    <section className="panel flex flex-col gap-3 px-4 pt-3.5 pb-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="panel-title">
          每日发电量 <span className="text-muted-foreground ml-1 font-normal text-(length:--work-note)">kWh</span>
        </h2>
        <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-(length:--work-note)">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-(--series-primary)" />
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
      <div className="text-muted-foreground relative grid min-h-[clamp(190px,28svh,270px)] grow grid-cols-[auto_minmax(0,1fr)] gap-2 text-(length:--work-note) tabular-nums">
        <div className="relative mt-3 mb-6 flex flex-col justify-between text-right leading-none">
          {[4, 3, 2, 1, 0].map((tick) => (
            <span key={tick} className="h-0">
              <span className="block -translate-y-1/2">{number(tick * step)}</span>
            </span>
          ))}
        </div>
        <div className="overflow-x-auto px-1.5 pt-3 pb-6">
          <div
            className="relative isolate flex h-full"
            style={{ minWidth: `${calendar.length * 16}px` }}
            onPointerLeave={() => setHover(undefined)}
          >
            {[4, 3, 2, 1, 0].map((tick) => (
              <div
                key={tick}
                style={{ bottom: `${tick * 25}%` }}
                className={cn(
                  "pointer-events-none absolute inset-x-0 border-t",
                  tick === 0 ? "border-input" : "border-dashed",
                )}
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
              const label = showLabel && <span className="absolute top-full mt-1.5 text-xs">{date.slice(-2)}</span>;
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
                    if (event.pointerType !== "touch") setHover(day.date);
                  }}
                  onClick={() => {
                    selectDate(day.date);
                    setHover(undefined);
                  }}
                  onFocus={() => {
                    setHover(undefined);
                    selectDate(day.date);
                  }}
                  onKeyDown={moveDay}
                  tabIndex={day.date === selected.date ? 0 : -1}
                  aria-label={`${day.date} 发电 ${number(day.kwh)} kWh，V${day.version}`}
                  aria-pressed={day.date === selected.date}
                  className="focus-visible:outline-ring relative flex min-w-0 flex-1 items-end justify-center rounded-sm hover:bg-(--series-primary)/8 focus-visible:outline-2 focus-visible:-outline-offset-2 aria-pressed:bg-(--series-primary)/8"
                >
                  <span
                    style={day.kwh === 0 ? undefined : { height: asPercent(day.kwh) }}
                    className={cn(
                      "bg-(--series-primary)/80 motion-safe:transition-[scale,background-color] motion-safe:duration-300 motion-safe:ease-out",
                      day.kwh === 0
                        ? "z-20 size-1.5 translate-y-1/2 rounded-full"
                        : "min-h-px w-[66%] max-w-7 origin-bottom rounded-t-[3px] motion-safe:starting:scale-y-0",
                      day.date === selected.date && "bg-(--series-primary)",
                    )}
                  />
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        {preview && (
          <span
            aria-hidden="true"
            className={cn(
              "bg-popover text-popover-foreground pointer-events-none absolute top-0 z-30 flex max-w-full flex-wrap items-baseline gap-x-2 rounded-md border px-2 py-1 text-xs shadow-sm",
              Number(preview.date.slice(-2)) <= calendar.length / 2 ? "right-0" : "left-0",
            )}
          >
            <span>{preview.date.slice(5).replace("-", "/")}</span>
            <strong>{number(preview.kwh)} kWh</strong>
            <span>V{preview.version}</span>
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 border-t pt-2.5 text-(length:--work-body)">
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
              修订日报
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
