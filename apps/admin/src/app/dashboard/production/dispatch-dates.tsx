import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { type Plan, type Schedule, scheduleError } from "./production";

function validDate(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function invalidDate({ startDate, endDate }: Schedule) {
  return !validDate(startDate) || !validDate(endDate);
}

export function sameDates(left: Schedule, right: Schedule) {
  return left.startDate === right.startDate && left.endDate === right.endDate;
}

type DatedRow = { key: number; plan: Plan; dates: Schedule };

export function checkDates(selected: DatedRow[]) {
  const datesByPlan = new Map<string, DatedRow[]>();
  const duplicates = new Set<number>();
  const overlaps = new Set<number>();
  const invalid = new Set<number>();
  for (const row of selected) {
    const { startDate, endDate } = row.dates;
    if (invalidDate(row.dates) || scheduleError(row.dates, row.plan.months)) {
      invalid.add(row.key);
      continue;
    }
    const previous = datesByPlan.get(row.plan.id) ?? [];
    for (const other of previous) {
      if (startDate > other.dates.endDate || endDate < other.dates.startDate) continue;
      // 服务按方案和完整起止日判重。仅部分重叠的计划分别生成工单。
      const same = sameDates(row.dates, other.dates);
      (same ? duplicates : overlaps).add(row.key).add(other.key);
    }
    previous.push(row);
    datesByPlan.set(row.plan.id, previous);
  }
  return { duplicates, overlaps, invalid };
}

export function DispatchDates({
  last,
  count,
  disabled,
  draft,
  change,
  apply,
}: {
  last: Schedule;
  count: number;
  disabled: boolean;
  draft?: Schedule;
  change: (value?: Schedule) => void;
  apply: (dates: Schedule) => void;
}) {
  const dates = draft ?? last;
  const error = scheduleError(dates) || (invalidDate(dates) && "请填写有效日期，年份限 1000 至 9999。");
  return (
    <section aria-label="统一填写计划日期" className="bg-muted/50 space-y-2 rounded-lg p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">统一填写计划日期</h3>
        <span className="text-muted-foreground text-xs">仅覆盖已勾选行，应用后可逐行调整</span>
      </div>
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        {(["startDate", "endDate"] as const).map((key) => (
          <Label key={key} className="grid min-w-0 gap-1.5 text-xs">
            {key === "startDate" ? "统一开始日期" : "统一结束日期"}
            <Input
              type="date"
              min={key === "endDate" && dates.startDate ? dates.startDate : "1000-01-01"}
              max="9999-12-31"
              value={dates[key]}
              disabled={disabled}
              onChange={(event) => {
                const next = { ...dates, [key]: event.target.value };
                change(sameDates(next, last) ? undefined : next);
              }}
            />
          </Label>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || !count || !!error}
          onClick={() => apply(dates)}
        >
          应用到已选 {count} 条
        </Button>
      </div>
      {draft && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {error ? (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          ) : (
            <p role="status" className="text-muted-foreground text-xs">
              统一日期尚未应用，请先应用或取消修改。
            </p>
          )}
          <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => change()}>
            取消统一填写
          </Button>
        </div>
      )}
    </section>
  );
}
