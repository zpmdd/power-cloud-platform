import { useId } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { type Schedule, scheduleError } from "./production";

export function ScheduleFields({
  value,
  change,
  disabled,
  months,
}: {
  value: Schedule;
  change: (dates: Schedule) => void;
  disabled: boolean;
  months?: number[];
}) {
  const prefix = useId();
  const { startDate, endDate } = value;
  const error = scheduleError(value, months);
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${prefix}-start`}>计划开始日期</Label>
          <Input
            id={`${prefix}-start`}
            type="date"
            required
            min="1000-01-01"
            max="9999-12-31"
            value={startDate}
            disabled={disabled}
            onChange={(event) => change({ startDate: event.target.value, endDate })}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${prefix}-end`}>计划结束日期</Label>
          <Input
            id={`${prefix}-end`}
            type="date"
            required
            min={startDate || "1000-01-01"}
            max="9999-12-31"
            value={endDate}
            disabled={disabled}
            onChange={(event) => change({ startDate, endDate: event.target.value })}
          />
        </div>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </div>
  );
}
