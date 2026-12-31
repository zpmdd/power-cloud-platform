import { type Ref, useState } from "react";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import type { Filters } from "./grid-report";
import type { OwnerScope } from "./owner-report";
import type { StatisticsView } from "./production-statistics";

const months = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0"));

function ScopeChoice({ label, field }: { label: string; field: OwnerScope["owner"] }) {
  const { value, change, options, disabled } = field;
  const selected = options[value];
  return (
    <div data-energy-field="">
      <span className="shrink-0">{label}</span>
      <Select value={value} onValueChange={change} disabled={disabled}>
        <SelectTrigger aria-label={label} title={selected} className="w-40 min-w-0">
          <SelectValue>
            <span className="truncate">{selected ?? (disabled ? "—" : "请重新选择")}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" className="max-w-[calc(100vw-1rem)]">
          {Object.entries(options).map(([key, text]) => (
            <SelectItem key={key} value={key}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function PeriodPicker({
  label,
  value,
  choose,
}: {
  label: "年度" | "月份" | "起始月" | "结束月";
  value: string;
  choose: (value: string) => void;
}) {
  const annual = label === "年度";
  const range = label === "起始月" || label === "结束月";
  const step = annual ? 10 : 1;
  const start = Math.floor(Number(value.slice(0, 4)) / step) * step;
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(start);
  const options = annual ? Array.from({ length: step }, (_, index) => String(page + index)) : months;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setPage(start);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={`选择${label}，当前${value}`}
          className="gap-1.5 px-2 tabular-nums"
        >
          <CalendarDays className="text-muted-foreground" />
          {value}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        aria-label={`选择${label}`}
        className="max-h-(--radix-popover-content-available-height) w-64 max-w-[calc(100vw-1.5rem)] gap-2 overflow-y-auto"
      >
        {!range && (
          <div className="flex items-center justify-between text-sm font-medium tabular-nums">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={annual ? "前十年" : "上一年"}
              disabled={page <= 1000}
              onClick={() => setPage(page - step)}
            >
              <ChevronLeft />
            </Button>
            {annual ? `${page}–${page + step - 1}` : `${page} 年`}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={annual ? "后十年" : "下一年"}
              disabled={page + step > 9999}
              onClick={() => setPage(page + step)}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
        <div className={annual ? "grid grid-cols-2 gap-1" : "grid grid-cols-3 gap-1"}>
          {options.map((text) => {
            const next = label === "月份" ? `${page}-${text}` : text;
            return (
              <Button
                key={next}
                type="button"
                variant={value === next ? "default" : "ghost"}
                aria-pressed={value === next}
                onClick={() => {
                  choose(next);
                  setOpen(false);
                }}
              >
                {text}
              </Button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function StatisticsConditions({
  kind,
  scope,
  month,
  setMonth,
  filters,
  change,
  lagOnly,
  setLagOnly,
  exportRef,
  reload,
}: {
  kind: StatisticsView;
  scope?: OwnerScope;
  month: string;
  setMonth: (value: string) => void;
  filters: Filters;
  change: (value: Filters) => void;
  lagOnly: boolean;
  setLagOnly: (value: boolean) => void;
  exportRef: Ref<HTMLDivElement>;
  reload: () => void;
}) {
  return (
    <>
      <div data-energy-fields={kind}>
        {scope && (
          <>
            <ScopeChoice label="业主" field={scope.owner} />
            <ScopeChoice label="电站名称" field={scope.station} />
          </>
        )}
        {kind === "generation-year" ? (
          <>
            <div data-energy-field="">
              <span>年度</span>
              <PeriodPicker label="年度" value={month.slice(0, 4)} choose={(year) => setMonth(year + month.slice(4))} />
            </div>
            <div data-energy-field="">
              <span>月度</span>
              <div data-energy-range="">
                <PeriodPicker
                  label="起始月"
                  value={months[filters.start - 1]}
                  choose={(value) => change({ ...filters, start: Number(value) })}
                />
                <span aria-hidden>–</span>
                <PeriodPicker
                  label="结束月"
                  value={months[filters.end - 1]}
                  choose={(value) => change({ ...filters, end: Number(value) })}
                />
              </div>
            </div>
          </>
        ) : (
          <div data-energy-field="">
            <span>月份</span>
            <PeriodPicker label="月份" value={month} choose={setMonth} />
          </div>
        )}
      </div>
      {kind === "generation-month" && (
        <label data-energy-lag="" className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={lagOnly}
            onChange={(e) => setLagOnly(e.target.checked)}
            className="accent-primary size-4 shrink-0"
          />
          仅看上网负偏差（当年完成率落后进度 ≥ 10 个百分点）
        </label>
      )}
      <div data-energy-actions="" className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={reload}>
          统计
        </Button>
        <div data-statistics-export className="contents" ref={exportRef} />
      </div>
    </>
  );
}
