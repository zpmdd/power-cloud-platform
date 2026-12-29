import { type ReactNode, useState } from "react";

import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type Plan, statusNames } from "@/lib/power";

import { useStation } from "../_components/scope";
import { defaultFilters, type Filters, inspectionQuery, statuses } from "./inspection";

// 表单内下拉还会渲染原生选项。间距只放在参与布局的标签和控件之间。
export const field = "flex min-w-0 flex-col gap-1";

export function QueryGrid({ children, layout }: { children: ReactNode; layout: "execution" | "all" | "period" }) {
  return (
    <div className="@container/query min-w-0">
      <div
        className={cn(
          "grid min-w-0 grid-cols-1 items-end gap-x-3 gap-y-2 @min-[364px]/query:grid-cols-2 @min-[740px]/query:grid-cols-4",
          "[&_label]:text-muted-foreground leading-snug font-medium text-(length:--work-label) [&_label]:leading-snug [&_label]:text-(length:--work-label)",
          "[&_input]:text-foreground [&_input]:h-[36px] [&_input]:px-2 [&_input]:py-0 [&_input]:font-medium [&_input]:text-(length:--work-body)",
          "[&_button]:h-[36px] [&_button]:py-0 [&_button]:leading-snug [&_button]:text-(length:--work-body)",
          layout === "execution" && "@min-[820px]/query:grid-cols-[repeat(4,minmax(0,1fr))_minmax(196px,1.25fr)]",
          layout === "period" && "@min-[900px]/query:grid-cols-5",
        )}
      >
        {children}
      </div>
    </div>
  );
}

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
  options: [key: T, label: string, textValue?: string][];
  change: (value: T) => void;
}) {
  return (
    <div className={field}>
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value}
        onValueChange={(next) => {
          const selected = options.find(([key]) => key === next);
          if (selected) change(selected[0]);
        }}
      >
        <SelectTrigger
          id={id}
          className="bg-card text-foreground w-full min-w-0 whitespace-pre data-[size=default]:h-[36px] [&_[data-slot=select-value]]:min-w-0"
          title={options.find(([key]) => key === value)?.[1]}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" className="max-w-[min(28rem,90vw)]">
          {options.map(([key, name, textValue = name]) => (
            <SelectItem
              key={key}
              value={key}
              textValue={textValue}
              title={name}
              className="[overflow-wrap:anywhere] whitespace-pre-wrap"
            >
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function DateRange({
  planned = false,
  draft,
  invalid,
  change,
}: {
  planned?: boolean;
  draft: Filters;
  invalid: boolean;
  change: (next: Filters) => void;
}) {
  const keys = planned ? (["plannedStartDate", "plannedEndDate"] as const) : (["startDate", "endDate"] as const);
  return keys.map((key, index) => (
    <div className={field} key={key}>
      <Label htmlFor={`inspection-${key}`}>
        {planned ? "计划" : "派单"}
        {index === 0 ? "起始日" : "结束日"}
      </Label>
      <Input
        id={`inspection-${key}`}
        type="date"
        required={!planned && !draft.startDate && !draft.endDate}
        max="9999-12-31"
        className="tabular-nums"
        aria-invalid={invalid}
        value={draft[key]}
        onChange={(event) => change({ ...draft, [key]: event.target.value })}
      />
    </div>
  ));
}

export function InspectionFilters({
  plans,
  historicalPlanIds = [],
  workPlans,
  applied,
  apply,
}: {
  plans: Plan[];
  historicalPlanIds?: string[];
  workPlans?: string[];
  applied: Filters;
  apply: (next: Filters) => void;
}) {
  const { month } = useStation();
  const [draft, setDraft] = useState(applied);
  const { period, startDate, endDate, plannedStartDate, plannedEndDate } = draft;
  const changed = period !== applied.period || inspectionQuery(draft) !== inspectionQuery(applied);
  const invalidRange = period === "range" && Boolean(endDate) && startDate > endDate;
  const invalidPlan = Boolean(plannedEndDate) && plannedStartDate > plannedEndDate;
  const invalid = invalidRange || invalidPlan;
  const filteredByPlanDate = Boolean(applied.plannedYear || applied.plannedStartDate || applied.plannedEndDate);
  const historical = historicalPlanIds.filter((id) => !plans.some((plan) => plan.id === id));

  function reset() {
    const next = defaultFilters(month);
    setDraft(next);
    apply(next);
  }

  return (
    <form
      className="panel space-y-2 p-3"
      aria-label="巡检查询"
      onSubmit={(event) => {
        event.preventDefault();
        if (!invalid) apply({ ...draft, workPlan: draft.workPlan.trim() });
      }}
    >
      <QueryGrid layout={period === "all" ? "all" : "period"}>
        <Choice
          id="inspection-plan"
          label="巡检方案"
          value={draft.planId}
          options={[
            ["all", "全部方案"],
            ...plans.map((plan): [string, string, string] => [plan.id, `「${plan.name}」`, plan.name]),
            ...historical.map((id): [string, string] => [id, `历史编号 ${id}（目录缺失）`]),
          ]}
          change={(planId) => setDraft({ ...draft, planId })}
        />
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
        <div className={field}>
          <Label htmlFor="inspection-planned-year">计划年度（开始年）</Label>
          <Input
            id="inspection-planned-year"
            inputMode="numeric"
            pattern="[1-9][0-9]{3}"
            maxLength={4}
            title="请输入四位计划开始年度"
            placeholder="不限"
            className="tabular-nums"
            value={draft.plannedYear}
            onChange={(event) => setDraft({ ...draft, plannedYear: event.target.value })}
          />
        </div>
        <div className={cn(field, (period === "year" || period === "month") && "@min-[900px]/query:col-span-2")}>
          <Label htmlFor="inspection-work-plan">工作计划</Label>
          <Input
            id="inspection-work-plan"
            list="inspection-work-plans"
            autoComplete="off"
            maxLength={80}
            placeholder="完整名称"
            value={draft.workPlan}
            onChange={(event) => setDraft({ ...draft, workPlan: event.target.value })}
          />
          <datalist id="inspection-work-plans">
            {workPlans?.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>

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
        {period === "year" && (
          <label htmlFor="inspection-dispatch-year" className={field}>
            派单年度
            <Input
              id="inspection-dispatch-year"
              type="text"
              inputMode="numeric"
              aria-label="派单年度"
              pattern="[1-9][0-9]{3}"
              required
              maxLength={4}
              title="请输入四位年度"
              className="text-foreground tabular-nums"
              value={draft.year}
              onChange={(event) => setDraft({ ...draft, year: event.target.value })}
            />
          </label>
        )}
        {period === "month" && (
          <label htmlFor="inspection-dispatch-month" className={field}>
            派单月份
            <Input
              id="inspection-dispatch-month"
              type="month"
              aria-label="派单月份"
              required
              min="1000-01"
              max="9999-12"
              pattern="[1-9][0-9]{3}-(0[1-9]|1[0-2])"
              placeholder="YYYY-MM"
              className="text-foreground tabular-nums"
              value={draft.month}
              onChange={(event) => setDraft({ ...draft, month: event.target.value })}
            />
          </label>
        )}
        {period === "range" && <DateRange draft={draft} invalid={invalidRange} change={setDraft} />}
        <DateRange planned draft={draft} invalid={invalidPlan} change={setDraft} />
        <div className="text-foreground flex flex-wrap gap-2 @min-[364px]/query:col-start-[-2] @min-[364px]/query:justify-end">
          <Button type="submit" disabled={invalid}>
            查询
          </Button>
          <Button type="button" variant="outline" onClick={reset}>
            重置
          </Button>
        </div>
      </QueryGrid>
      {invalid && (
        <div role="alert" className="text-destructive text-(length:--work-body)">
          {invalidRange && <p>派单起始日不能晚于结束日。</p>}
          {invalidPlan && <p>计划起始日不能晚于结束日。</p>}
        </div>
      )}
      {!invalid && (changed || filteredByPlanDate || historical.length > 0) && (
        <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-(length:--work-label)" role="status">
          {changed && <span className="text-(--series-primary)">条件已改，结果仍为上次查询。</span>}
          {filteredByPlanDate && <span>已排除未记录计划日期的任务。</span>}
          {historical.length > 0 && <span>{historical.length} 个历史方案缺少目录记录，仅供查询。</span>}
        </div>
      )}
    </form>
  );
}
