import { useState } from "react";

import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { monthLabel, number, type Station } from "@/lib/power";

import { FileButton } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Choice } from "./filters";
import type { Summary } from "./inspection";
import { RateCell } from "./statistics";

const names = { production: "生产任务", inspection: "巡检任务" };
const taskTypes = { all: "全部任务", ...names };
const months = Array.from({ length: 12 }, (_, i): [string, string] => [String(i + 1), `${i + 1} 月`]);

type Totals = Summary & { inProgressCount: number };
type Group = {
  taskType: keyof typeof names;
  dateField: "startDate" | "assignedAt";
  summary: Totals;
  byMonth: (Totals & { month: string })[];
};
type Criteria = { taskType: keyof typeof taskTypes; year: string; startMonth: string; endMonth: string };
type Execution = {
  stationId: string;
  year: string;
  startMonth: number;
  endMonth: number;
  taskType: keyof typeof taskTypes;
  snapshot: string;
  groups: Group[];
};

function matchesQuery(data: Execution, stationId: string, selection: Criteria) {
  const types = selection.taskType === "all" ? Object.keys(names) : [selection.taskType];
  return (
    data.stationId === stationId &&
    data.year === selection.year &&
    data.startMonth === Number(selection.startMonth) &&
    data.endMonth === Number(selection.endMonth) &&
    data.taskType === selection.taskType &&
    /^[0-9a-f]{64}$/.test(data.snapshot) &&
    Array.isArray(data.groups) &&
    data.groups.length === types.length &&
    types.every((type) => {
      const group = data.groups.find((row) => row.taskType === type);
      return (
        group?.dateField === (type === "production" ? "startDate" : "assignedAt") &&
        Array.isArray(group.byMonth) &&
        group.byMonth.length === data.endMonth - data.startMonth + 1 &&
        group.byMonth.every((row, i) => row.month === `${data.year}-${String(data.startMonth + i).padStart(2, "0")}`)
      );
    })
  );
}

function Counts({ row }: { row: Totals }) {
  return (
    <>
      <td>{number(row.total)}</td>
      <td>{number(row.inProgressCount)}</td>
      <td className={row.byStatus.submitted ? "font-medium text-amber-700 dark:text-amber-300" : undefined}>
        {number(row.byStatus.submitted)}
      </td>
      <RateCell count={row.byStatus.archived} rate={row.archiveRate} color="bg-(--series-secondary)" />
      <RateCell count={row.executedCount} rate={row.executionRate} color="bg-(--series-primary)" />
      <td>{number(row.byStatus.returned)}</td>
      <td>{number(row.returnCount)}</td>
    </>
  );
}

function MonthlyTable({ group }: { group: Group }) {
  const title = names[group.taskType];
  const basis = group.dateField === "startDate" ? "计划开始月" : "派单月";
  return (
    <section className="panel min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3.5 @xl:px-5">
        <h2 className="panel-title">{title}</h2>
        <span className="text-muted-foreground text-xs">
          按{basis}统计 · 共 {number(group.summary.total)} 项
        </span>
      </div>
      {group.summary.total ? (
        <div className="overflow-x-auto">
          <table
            className="data-table text-right @max-5xl:[&_td]:px-2 @max-5xl:[&_th]:px-2"
            aria-label={`${title}逐月统计`}
          >
            <thead>
              <tr>
                <th className="bg-muted sticky left-0 text-left">{basis}</th>
                <th>总任务</th>
                <th>执行中</th>
                <th>未审核</th>
                <th>已归档 / 归档率</th>
                <th>已执行 / 执行率</th>
                <th>当前退回</th>
                <th>累计退回次数</th>
              </tr>
            </thead>
            <tbody>
              <tr className="bg-muted/40 font-medium">
                <td className="bg-muted sticky left-0 text-left">区间合计</td>
                <Counts row={group.summary} />
              </tr>
              {group.byMonth.map((row) => (
                <tr key={row.month} className={row.total === 0 ? "text-muted-foreground" : undefined}>
                  <td className="bg-card sticky left-0 text-left">{monthLabel(row.month)}</td>
                  <Counts row={row} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>所选月份没有{title}</Empty>
      )}
    </section>
  );
}

export function MonthlyExecution({ station }: { station: Station }) {
  const { role, month } = useStation();
  const [selection, setSelection] = useState<Criteria>({
    taskType: "all",
    year: month.slice(0, 4),
    startMonth: "1",
    endMonth: "12",
  });
  const [draft, setDraft] = useState(selection);
  const query = new URLSearchParams(selection).toString();
  const changed = new URLSearchParams(draft).toString() !== query;
  const invalid = Number(draft.startMonth) > Number(draft.endMonth);
  const path = stationPath(station.id, "inspections/execution");
  const result = useResource<Execution>(role, `${path}?${query}`);
  const { data } = result;
  if (data && !matchesQuery(data, station.id, selection)) {
    return <Pending error="报表与所选电站或查询条件不符，请重新查询。" reload={result.reload} />;
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="panel space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <form
            id="execution-filters"
            aria-label="任务执行统计查询"
            className="grid w-full grid-cols-2 gap-3 @2xl:grid-cols-4 @4xl:flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (invalid) return;
              setSelection(draft);
              // 快速切回同一组条件也只显示本次请求的结果。
              result.reload();
            }}
          >
            <Choice<keyof typeof taskTypes>
              id="execution-type"
              label="任务类型"
              value={draft.taskType}
              options={[
                ["all", taskTypes.all],
                ["production", names.production],
                ["inspection", names.inspection],
              ]}
              change={(taskType) => setDraft({ ...draft, taskType })}
            />
            <div className="space-y-2">
              <Label className="text-muted-foreground text-xs" htmlFor="execution-year">
                统计年度
              </Label>
              <Input
                id="execution-year"
                inputMode="numeric"
                required
                maxLength={4}
                pattern="[1-9][0-9]{3}"
                title="请输入四位年度"
                value={draft.year}
                onChange={(event) => setDraft({ ...draft, year: event.target.value })}
              />
            </div>
            <Choice
              id="execution-start"
              label="起始月"
              options={months}
              value={draft.startMonth}
              change={(startMonth) => setDraft({ ...draft, startMonth })}
            />
            <Choice
              id="execution-end"
              label="截止月"
              options={months}
              value={draft.endMonth}
              change={(endMonth) => setDraft({ ...draft, endMonth })}
            />
          </form>
          <div className="flex gap-2">
            <Button type="submit" form="execution-filters" variant="outline" disabled={invalid}>
              <Search />
              查询
            </Button>
            {data && (
              <FileButton
                key={`${data.snapshot}:${changed}`}
                path={`${path}/export?${query}&snapshot=${data.snapshot}`}
                filename={`${station.id}-任务执行统计-${selection.year}年${selection.startMonth}至${selection.endMonth}月-${taskTypes[selection.taskType]}.csv`}
                disabled={changed || !data.groups.some((group) => group.summary.total)}
              />
            )}
          </div>
        </div>
        {invalid && (
          <p role="alert" className="text-destructive text-xs">
            起始月不能晚于截止月。
          </p>
        )}
        <p className="text-muted-foreground text-xs leading-relaxed" role="status">
          {changed && <span className="text-(--series-primary)">条件已修改，查询后可导出。 </span>}
          <span>
            {selection.year} 年 {selection.startMonth} 至 {selection.endMonth} 月 · {taskTypes[selection.taskType]}。
          </span>
          待填报和已退回计入执行中，已提交待审计入未审核，审核归档后计为完成。
        </p>
      </div>
      {data ? data.groups.map((group) => <MonthlyTable key={group.taskType} group={group} />) : <Pending {...result} />}
    </div>
  );
}
