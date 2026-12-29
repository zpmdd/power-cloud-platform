import { useId } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { Schedule } from "./production";

// 空字符串表示不限，null 表示日期控件里有尚未填完整的内容。
type Period = { from: string | null; to: string | null };
export const allDates: Period = { from: "", to: "" };

function validDate(value: string | null) {
  if (!value || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function periodError({ from, to }: Period) {
  if ((from !== "" && !validDate(from)) || (to !== "" && !validDate(to))) {
    return "请填写有效的查询日期，年份限 1000 至 9999。";
  }
  return from && to && from > to ? "查询结束日不能早于查询开始日。" : "";
}

export function overlapsPeriod({ startDate, endDate }: Schedule, { from, to }: Period) {
  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) return false;
  return (!from || endDate >= from) && (!to || startDate <= to);
}

export function TaskPeriodFilter({
  value,
  change,
  error,
}: {
  value: Period;
  change: (period: Period) => void;
  error: string;
}) {
  const errorId = useId();
  return (
    <div className="contents">
      {(["from", "to"] as const).map((key) => {
        const update = (input: HTMLInputElement) =>
          change({ ...value, [key]: input.validity.badInput ? null : input.value });
        return (
          <Label key={key} className="text-muted-foreground grid min-w-0 gap-1 text-xs">
            <span className="shrink-0">{key === "from" ? "查询开始日" : "查询结束日"}</span>
            <Input
              className="text-foreground w-full min-w-0 font-normal tabular-nums"
              type="date"
              min="1000-01-01"
              max="9999-12-31"
              value={value[key] ?? ""}
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
              onInput={(event) => {
                if (event.currentTarget.validity.badInput || value[key] === null) update(event.currentTarget);
              }}
              onChange={(event) => update(event.currentTarget)}
            />
          </Label>
        );
      })}
      {error ? (
        <p id={errorId} role="alert" className="text-destructive col-span-full text-xs">
          {error}
        </p>
      ) : (
        <p className="text-muted-foreground col-span-full text-xs">
          可只填一端。计划期与查询日期有重叠即显示，含首尾两日。
        </p>
      )}
    </div>
  );
}
