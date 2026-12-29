"use client";

import { type KeyboardEvent, useId, useMemo, useState } from "react";

import { cn } from "cn";

import {
  categoryAxis,
  chartModel,
  chartReading,
  linePaths,
  type StatisticsRow,
  tickLabel,
} from "./statistics-chart-model";

type Props = {
  title: string;
  unit: string;
  kind: "bar" | "line" | "horizontal";
  data: readonly StatisticsRow[];
  series: readonly string[];
  description?: string;
  decimals?: number;
};
type Model = NonNullable<ReturnType<typeof chartModel>>;

const palette = ["--series-primary", "--series-secondary", "--chart-5", "--chart-4", "--chart-3"];
const note = "text-(length:--work-note) text-muted-foreground";
const height = "h-[clamp(162px,23svh,244px)]";

function Grid({ model, horizontal }: { model: Model; horizontal?: boolean }) {
  return model.ticks.map((tick) => {
    const at = `${model.percent(tick)}%`;
    return (
      <span
        aria-hidden="true"
        key={tick}
        className={cn(
          "pointer-events-none absolute",
          horizontal ? "inset-y-0 border-l" : "inset-x-0 border-t",
          tick === 0 ? "border-input" : "border-border border-dashed",
        )}
        style={horizontal ? { left: at } : { bottom: at }}
      />
    );
  });
}

function Lines({ model, colors }: { model: Model; colors: string[] }) {
  const id = useId();
  return (
    <svg
      aria-hidden="true"
      className="motion-safe:animate-in motion-safe:fade-in pointer-events-none absolute inset-0 size-full overflow-visible motion-safe:duration-300"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      {colors.map((color, column) => {
        const { line, area } = linePaths(model.rows, column, model.percent);
        if (!line.includes("L")) return null;
        const gradient = `${id}-fill-${column}`;
        return (
          <g key={gradient} color={color}>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity=".18" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".025" />
              </linearGradient>
            </defs>
            <path d={area} fill={`url(#${gradient})`} />
            <path
              d={line}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeDasharray={column % 2 ? "6 4" : undefined}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      })}
    </svg>
  );
}

function Mark({ value, kind, model }: { value: number | null; kind: Props["kind"]; model: Model }) {
  if (value === null) return null;
  const end = model.percent(value);
  if (kind === "line") {
    return (
      <span
        className="bg-card ring-card motion-safe:animate-in motion-safe:fade-in absolute left-1/2 size-2 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-current ring-1 group-data-[active=true]/reading:size-2.5 group-data-[active=true]/reading:bg-current motion-safe:duration-300"
        style={{ bottom: `${end}%` }}
      />
    );
  }
  const horizontal = kind === "horizontal";
  if (value === 0) {
    return (
      <span
        className={cn(
          "ring-card absolute size-1.5 -translate-x-1/2 rounded-full bg-current ring-1",
          !horizontal && "left-1/2 translate-y-1/2",
        )}
        style={horizontal ? { left: `${end}%` } : { bottom: `${end}%` }}
      />
    );
  }
  const origin = model.percent(0);
  const offset = `${Math.min(origin, end)}%`;
  const span = Math.abs(end - origin);
  const length = `${span}%`;
  return (
    <span
      className={cn(
        "absolute bg-current opacity-85 group-data-[active=true]/reading:opacity-100 motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out",
        horizontal ? "h-[64%] motion-safe:starting:scale-x-0" : "left-0 w-full motion-safe:starting:scale-y-0",
        horizontal && (value > 0 ? "origin-left rounded-r-sm" : "origin-right rounded-l-sm"),
        !horizontal && (value > 0 ? "origin-bottom rounded-t-sm" : "origin-top rounded-b-sm"),
      )}
      style={horizontal ? { left: offset, width: length } : { bottom: offset, height: length }}
    >
      {/* 极短的柱只在实际端点画刻线，柱长仍按原比例。 */}
      {span < 1 && (
        <span
          className={cn(
            "absolute bg-current",
            horizontal ? "inset-y-0 w-[2px] -translate-x-1/2" : "inset-x-0 h-[2px] translate-y-1/2",
          )}
          style={horizontal ? { left: value > 0 ? "100%" : 0 } : { bottom: value > 0 ? "100%" : 0 }}
        />
      )}
    </span>
  );
}

function move(event: KeyboardEvent<HTMLButtonElement>, index: number, count: number) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const targets: Record<string, number> = {
    ArrowLeft: index - 1,
    ArrowUp: index - 1,
    ArrowRight: index + 1,
    ArrowDown: index + 1,
    Home: 0,
    End: count - 1,
  };
  if (!Object.hasOwn(targets, event.key)) return;
  event.preventDefault();
  const next = Math.min(count - 1, Math.max(0, targets[event.key]));
  event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
}

// 只在挂载或图内宽度变化时定位选中项，保留手动横滚和临时悬浮读数。
export function revealReading(plot: HTMLDivElement | null) {
  if (!plot) return;
  let width = 0;
  const reveal = () => {
    const view = plot.getBoundingClientRect();
    if (!view.width || view.width === width) return;
    width = view.width;
    if (plot.scrollWidth <= plot.clientWidth) return;
    const point = plot.querySelector('button[aria-pressed="true"]')?.getBoundingClientRect();
    if (point && (point.left < view.left || point.right > view.right)) {
      plot.scrollLeft += point.left - view.left - (width - point.width) / 2;
    }
  };
  reveal();
  const observer = new ResizeObserver(reveal);
  observer.observe(plot);
  return () => observer.disconnect();
}

export function StatisticsChart(props: Props) {
  // 调用方会重建数组。只有读数或维度变化时才重置选点和悬浮状态。
  const { kind, title, unit, series, data } = props;
  return <Chart key={JSON.stringify([kind, title, unit, series, data])} {...props} />;
}

function Chart({ title, unit, kind, data, series, description, decimals }: Props) {
  const id = useId();
  const model = useMemo(() => chartModel(data, series), [data, series]);
  const format = useMemo(() => chartReading(decimals), [decimals]);
  const [selected, select] = useState(() => model?.rows.find((row) => row.values.some((v) => v !== null))?.index ?? 0);
  const [hover, preview] = useState(-1);
  const horizontal = kind === "horizontal";
  const columns = series.map((name, column) => ({
    name,
    column,
    key: `${column}-${name}`,
    color: `var(${palette[column % palette.length]})`,
  }));
  const heading = (
    <figcaption className="min-w-0 flex-auto">
      <div className="flex flex-wrap items-baseline gap-y-1">
        <h2 className="panel-title" id={id}>
          {title}
        </h2>
        {unit && <span className={note}>（{unit}）</span>}
      </div>
      {description && <p className={cn(note, "mt-1")}>{description}</p>}
    </figcaption>
  );
  if (!model) {
    return (
      <figure className="panel min-w-0 p-4 wrap-anywhere" aria-labelledby={id}>
        {heading}
        <p className="work-status">所选范围暂无统计数据</p>
      </figure>
    );
  }
  const { rows, ticks } = model;
  const current = rows[selected] ?? rows[0];
  const active = rows[hover] ?? current;
  const reading = (value: number | null) => (value === null ? format(value) : `${format(value)} ${unit}`.trim());
  const controls = rows.map((row) => (
    <button
      type="button"
      key={`${row.index}-${row.label}`}
      className={cn(
        "group/reading focus-visible:outline-ring relative min-w-0 rounded-sm focus-visible:outline-2 focus-visible:-outline-offset-2 data-[active=true]:bg-(--series-primary)/8",
        horizontal ? "col-span-full grid grid-cols-subgrid items-center py-2" : "flex flex-1 items-stretch",
      )}
      aria-label={`${row.label}，${columns.map(({ name, column }) => `${name} ${reading(row.values[column])}`).join("，")}`}
      aria-pressed={current === row}
      data-active={active === row}
      tabIndex={current === row ? 0 : -1}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") preview(row.index);
      }}
      onPointerLeave={() => preview(-1)}
      onFocus={() => {
        preview(-1);
        select(row.index);
      }}
      onClick={() => select(row.index)}
      onKeyDown={(event) => move(event, row.index, rows.length)}
    >
      {horizontal ? (
        <>
          <span className="min-w-0 text-left @max-[480px]/chart:col-span-full">{row.label}</span>
          <span className="col-span-2 grid grid-cols-subgrid gap-y-[3px]" aria-hidden="true">
            {columns.map(({ column, key, color }) => (
              <span className="col-span-2 grid grid-cols-subgrid items-center" key={key} style={{ color }}>
                <span className="relative flex h-[1.5em] items-center">
                  <Grid model={model} horizontal />
                  <Mark value={row.values[column]} kind={kind} model={model} />
                </span>
                <span className="max-w-[44cqi] text-right font-semibold @min-[480px]/chart:max-w-[32cqi]">
                  {format(row.values[column])}
                </span>
              </span>
            ))}
          </span>
        </>
      ) : (
        <span className="relative flex w-full justify-center gap-[min(5%,4px)] px-[12%]" aria-hidden="true">
          {kind === "line" && active === row && (
            <span className="absolute inset-y-0 left-1/2 border-l border-dashed border-(--axis-ink)" />
          )}
          {columns.map(({ column, key, color }) => (
            <span
              key={key}
              style={{ color }}
              className={kind === "bar" ? "relative max-w-10 flex-1" : "absolute inset-0"}
            >
              <Mark value={row.values[column]} kind={kind} model={model} />
            </span>
          ))}
        </span>
      )}
    </button>
  ));
  const axis = categoryAxis(rows, kind === "bar" ? series.length : 1);
  const origin = model.percent(0);
  return (
    <figure
      className="panel @container/chart flex flex-wrap items-baseline gap-x-5 gap-y-2.5 px-4 pt-3.5 pb-3 leading-normal wrap-anywhere text-(length:--work-body) tabular-nums"
      aria-labelledby={id}
      aria-description="方向键逐项查看，Home 和 End 跳至首末项"
    >
      {heading}
      <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 font-medium text-(length:--work-note)">
        {columns.map(({ name, column, key, color }) => (
          <span className="inline-flex items-center gap-1.5" key={key}>
            <span
              className={cn(
                "shrink-0 rounded-xs",
                kind === "line" ? "w-5 border-t-[3px]" : "size-2.5 bg-current",
                kind === "line" && column % 2 && "border-dashed",
              )}
              style={{ color, borderColor: color }}
            />
            {name}
          </span>
        ))}
      </div>
      {horizontal ? (
        <div className="grid max-h-[19rem] min-w-0 basis-full grid-cols-[minmax(0,1fr)_minmax(4em,max-content)] gap-x-3 overflow-y-auto px-1.5 @min-[480px]/chart:grid-cols-[minmax(5em,min(24%,15em))_minmax(0,1fr)_minmax(4em,max-content)]">
          {controls}
          <div
            className={cn(
              note,
              "@container/scale relative flex justify-between gap-x-2 pt-1 @min-[480px]/chart:col-start-2",
            )}
            aria-hidden="true"
          >
            <span>{tickLabel(ticks[0])}</span>
            {origin >= 25 && origin <= 75 && (
              <span className="absolute -translate-x-1/2 @max-[24em]/scale:sr-only" style={{ left: `${origin}%` }}>
                0
              </span>
            )}
            <span>{tickLabel(ticks[ticks.length - 1])}</span>
          </div>
        </div>
      ) : (
        <div className="grid min-w-0 basis-full grid-cols-[auto_minmax(0,1fr)] gap-2.5 text-(length:--work-note)">
          <div
            className={cn(height, "text-muted-foreground mt-3 flex flex-col-reverse justify-between text-right")}
            aria-hidden="true"
          >
            {ticks.map((tick) => (
              <span className="leading-[0]" key={tick}>
                {tickLabel(tick)}
              </span>
            ))}
          </div>
          <div ref={revealReading} className="relative overflow-x-auto px-1.5 pt-3 pb-1">
            <div style={{ minWidth: axis.minWidth }}>
              <div className={cn(height, "relative flex")}>
                <Grid model={model} />
                {kind === "line" && <Lines model={model} colors={columns.map(({ color }) => color)} />}
                {controls}
              </div>
              <div className="text-muted-foreground mt-3 flex text-center" aria-hidden="true">
                {rows.map((row) => (
                  <span
                    key={`${row.index}-${row.label}`}
                    className={cn("min-w-0 flex-1 px-0.5", active === row && "font-semibold text-(--series-primary)")}
                  >
                    {axis.labels[row.index]}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      {!horizontal && (
        <div
          aria-hidden="true"
          className="flex min-w-0 basis-full flex-wrap items-baseline gap-x-4 gap-y-1 border-t pt-2.5"
        >
          <strong>{active.label}</strong>
          {columns.map(({ name, column, key, color }) => (
            <span key={key} className="flex min-w-0 flex-wrap gap-x-1">
              {name} <b style={{ color }}>{format(active.values[column])}</b>
            </span>
          ))}
        </div>
      )}
    </figure>
  );
}
