import { useState } from "react";

import { RotateCcw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type Plan, statusNames } from "@/lib/power";

import { useStation } from "../_components/scope";
import { defaultFilters, type Filters, inspectionQuery, statuses } from "./inspection";

export function Choice<T extends string>({
  id,
  label,
  value,
  options,
  change,
}: {
  id: string;
  label: string;
  value: T;
  options: [T, string][];
  change: (value: T) => void;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <Label className="text-muted-foreground text-xs" htmlFor={id}>
        {label}
      </Label>
      <Select
        value={value}
        onValueChange={(next) => {
          const selected = options.find(([key]) => key === next);
          if (selected) change(selected[0]);
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {options.map(([key, name]) => (
            <SelectItem key={key} value={key}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function InspectionFilters({
  plans,
  applied,
  apply,
}: {
  plans: Plan[];
  applied: Filters;
  apply: (next: Filters) => void;
}) {
  const { month } = useStation();
  const [draft, setDraft] = useState(applied);
  const { period, startDate, endDate } = draft;
  const changed = period !== applied.period || inspectionQuery(draft) !== inspectionQuery(applied);
  const invalidRange = period === "range" && Boolean(endDate) && startDate > endDate;

  function reset() {
    const next = defaultFilters(month);
    setDraft(next);
    apply(next);
  }

  return (
    <form
      className="panel space-y-2 p-4"
      aria-label="巡检查询"
      onSubmit={(event) => {
        event.preventDefault();
        if (!invalidRange) apply(draft);
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-[1_1_10rem]">
          <Choice
            id="inspection-plan"
            label="巡检方案"
            value={draft.planId}
            options={[["all", "全部方案"], ...plans.map((plan): [string, string] => [plan.id, plan.name])]}
            change={(planId) => setDraft({ ...draft, planId })}
          />
        </div>
        <div className="min-w-0 flex-[1_1_7rem]">
          <Choice<Filters["status"]>
            id="inspection-status"
            label="当前状态"
            value={draft.status}
            options={[
              ["all", "全部状态"],
              ...statuses.map((status): [Filters["status"], string] => [status, statusNames[status]]),
            ]}
            change={(status) => setDraft({ ...draft, status })}
          />
        </div>
        <div className="min-w-0 flex-[1_1_8rem]">
          <Choice<Filters["period"]>
            id="inspection-period"
            label="派单日期"
            value={period}
            options={[
              ["all", "全部日期"],
              ["year", "按年度"],
              ["month", "按月份"],
              ["range", "日期范围"],
            ]}
            change={(value) => setDraft({ ...draft, period: value })}
          />
        </div>
        {period === "year" && (
          <Input
            type="text"
            inputMode="numeric"
            aria-label="派单年度"
            pattern="[1-9][0-9]{3}"
            required
            maxLength={4}
            title="请输入四位年度"
            className="w-24 tabular-nums"
            value={draft.year}
            onChange={(event) => setDraft({ ...draft, year: event.target.value })}
          />
        )}
        {period === "month" && (
          <Input
            type="month"
            aria-label="派单月份"
            required
            min="1000-01"
            max="9999-12"
            pattern="[1-9][0-9]{3}-(0[1-9]|1[0-2])"
            placeholder="YYYY-MM"
            className="w-40 tabular-nums"
            value={draft.month}
            onChange={(event) => setDraft({ ...draft, month: event.target.value })}
          />
        )}
        {period === "range" && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Input
              type="date"
              aria-label="派单起始日"
              required={!endDate}
              max="9999-12-31"
              className="w-40 tabular-nums"
              value={startDate}
              onChange={(event) => setDraft({ ...draft, startDate: event.target.value })}
            />
            <span className="text-muted-foreground text-xs">至</span>
            <Input
              type="date"
              aria-label="派单结束日"
              required={!startDate}
              max="9999-12-31"
              className="w-40 tabular-nums"
              aria-invalid={invalidRange}
              value={endDate}
              onChange={(event) => setDraft({ ...draft, endDate: event.target.value })}
            />
          </div>
        )}
        <div className="flex gap-2">
          <Button type="submit" disabled={invalidRange}>
            <Search />
            查询
          </Button>
          <Button type="button" variant="outline" onClick={reset}>
            <RotateCcw />
            重置
          </Button>
        </div>
      </div>
      {invalidRange ? (
        <p role="alert" className="text-destructive text-xs">
          起始日不能晚于结束日。
        </p>
      ) : (
        <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs empty:hidden" role="status">
          {period === "range" && <span>含起止两日，可只填一端。</span>}
          {changed && <span className="text-(--series-primary)">筛选条件已修改，点击查询后更新下方结果。</span>}
        </div>
      )}
    </form>
  );
}
