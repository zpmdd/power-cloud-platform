import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type Plan, statusNames } from "@/lib/power";

import { useStation } from "../_components/scope";
import { FilterGrid } from "../plans/filter-grid";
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
  options: [key: T, label: string, textValue?: string][];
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
        <SelectTrigger id={id} className="w-full whitespace-pre" title={options.find(([key]) => key === value)?.[1]}>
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
    <div className="min-w-0 space-y-2" key={key}>
      <Label className="text-muted-foreground text-xs" htmlFor={`inspection-${key}`}>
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
  const historical = historicalPlanIds.filter((id) => !plans.some((plan) => plan.id === id));

  function reset() {
    const next = defaultFilters(month);
    setDraft(next);
    apply(next);
  }

  return (
    <form
      className="panel space-y-3 p-4"
      aria-label="巡检查询"
      onSubmit={(event) => {
        event.preventDefault();
        if (!invalid) apply({ ...draft, workPlan: draft.workPlan.trim() });
      }}
    >
      <FilterGrid>
        <div className="min-w-0">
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
        </div>
        <div className="min-w-0">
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
        <div className="min-w-0 space-y-2">
          <Label className="text-muted-foreground text-xs" htmlFor="inspection-planned-year">
            计划年度（开始年）
          </Label>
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
        <div className="min-w-0 space-y-2">
          <Label className="text-muted-foreground text-xs" htmlFor="inspection-work-plan">
            工作计划（精确匹配）
          </Label>
          <Input
            id="inspection-work-plan"
            list="inspection-work-plans"
            autoComplete="off"
            maxLength={80}
            placeholder="选择或输入完整名称"
            value={draft.workPlan}
            onChange={(event) => setDraft({ ...draft, workPlan: event.target.value })}
          />
          <datalist id="inspection-work-plans">
            {workPlans?.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>

        <div className="min-w-0">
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
          <label htmlFor="inspection-dispatch-year" className="text-muted-foreground grid min-w-0 gap-2 text-xs">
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
          <label htmlFor="inspection-dispatch-month" className="text-muted-foreground grid min-w-0 gap-2 text-xs">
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
        <div className="flex gap-2">
          <Button type="submit" disabled={invalid}>
            查询
          </Button>
          <Button type="button" variant="outline" onClick={reset}>
            重置
          </Button>
        </div>
      </FilterGrid>
      {invalid ? (
        <div role="alert" className="text-destructive text-xs">
          {invalidRange && <p>派单起始日不能晚于结束日。</p>}
          {invalidPlan && <p>计划起始日不能晚于结束日。</p>}
        </div>
      ) : (
        <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs leading-relaxed" role="status">
          <span>日期范围含首尾，可只填一端。计划期与查询日期有重叠即匹配，每单计一次。派单与计划条件取交集。</span>
          {(draft.plannedYear || plannedStartDate || plannedEndDate) && (
            <span>未记录计划日期的任务不计入本次筛选。</span>
          )}
          {changed && <span className="text-(--series-primary)">筛选条件已修改，点击查询后更新下方结果。</span>}
        </div>
      )}
      {historical.length > 0 && (
        <p className="text-muted-foreground text-xs leading-relaxed">
          本站有 {historical.length} 个历史方案编号缺少目录记录，已单独列出，仅供查询。
        </p>
      )}
    </form>
  );
}
