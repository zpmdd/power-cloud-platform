import { useId } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { datesFor, type Schedule, scheduleError } from "./production";

export function workDispatchDates(month: string, planId: string, edited?: Schedule): Schedule {
  if (!planId) return { startDate: "", endDate: "" };
  return edited ?? datesFor(month);
}

export function ScheduleFields({
  value,
  change,
  disabled,
  months,
  work = false,
  awaitingPlan = false,
}: {
  value: Schedule;
  change: (dates: Schedule) => void;
  disabled: boolean;
  months?: number[];
  work?: boolean;
  awaitingPlan?: boolean;
}) {
  const prefix = useId();
  const { startDate, endDate } = value;
  const error = awaitingPlan && !startDate && !endDate ? "" : scheduleError(value, months);
  const errorId = error ? `${prefix}-error` : undefined;
  return (
    <div className="@container space-y-2">
      <div className="grid gap-3 @min-[420px]:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${prefix}-start`}>{work ? "计划开始时间（必填）" : "计划开始日期"}</Label>
          <Input
            id={`${prefix}-start`}
            type="date"
            required
            min="1000-01-01"
            max="9999-12-31"
            value={startDate}
            disabled={disabled}
            aria-describedby={errorId}
            onChange={(event) => change({ startDate: event.target.value, endDate })}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${prefix}-end`}>{work ? "计划结束时间（必填）" : "计划结束日期"}</Label>
          <Input
            id={`${prefix}-end`}
            type="date"
            required
            min={startDate || "1000-01-01"}
            max="9999-12-31"
            value={endDate}
            disabled={disabled}
            aria-describedby={errorId}
            onChange={(event) => change({ startDate, endDate: event.target.value })}
          />
        </div>
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
