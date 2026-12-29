import { Fragment, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { monthLabel, number, type Station } from "@/lib/power";

import { FileButton } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { StatisticsChart } from "../_components/statistics-chart";
import {
  type Criteria,
  type Execution,
  type Group,
  gridHeadings,
  matchesQuery,
  monthCells,
  names,
  type OrganizationRow,
  type Totals,
  taskTypes,
} from "./execution-data";
import { Choice, field, QueryGrid } from "./filters";
import { inspectionScope } from "./inspection";
import { RateCell } from "./statistics";

const months = Array.from({ length: 12 }, (_, i): [string, string] => [String(i + 1), `${i + 1} 月`]);

export function executionRange({ year, startMonth, endMonth, taskType }: Criteria) {
  const period = startMonth === endMonth ? startMonth : `${startMonth}–${endMonth}`;
  return `${year} 年 ${period} 月 · ${taskTypes[taskType]}`;
}

function Counts({ row, split }: { row: Totals; split: boolean }) {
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
      {split && (
        <>
          <td>{number(row.issuedCount ?? row.total)}</td>
          <td>{number(row.withdrawnCount ?? 0)}</td>
        </>
      )}
    </>
  );
}

export function MonthlyTable({ group }: { group: Group }) {
  const title = names[group.taskType];
  const inspection = group.taskType === "inspection";
  const split = inspection && group.summary.issuedCount !== undefined;
  const basis = group.dateField === "startDate" ? "计划开始月" : "派单月";
  return (
    <section className="panel min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5">
        <h2 className="panel-title">{title}</h2>
        <span className="text-muted-foreground text-(length:--work-label)">
          {inspection ? inspectionScope(group.summary) : `共 ${number(group.summary.total)} 项`}
        </span>
      </div>
      {group.summary.total || split ? (
        <div className="overflow-x-auto">
          <table
            className="data-table text-right @max-5xl:[&_td]:px-2 @max-5xl:[&_th]:px-2"
            aria-label={`${title}逐月统计`}
          >
            <thead>
              <tr>
                <th className="bg-muted sticky left-0 text-left">{basis}</th>
                <th>{inspection ? "有效任务" : "总任务"}</th>
                <th>执行中</th>
                <th>未审核</th>
                <th>已归档 / 归档率</th>
                <th>已执行 / 执行率</th>
                <th>当前退回</th>
                <th>累计退回次数</th>
                {split && (
                  <>
                    <th>累计派发</th>
                    <th>已核撤派</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              <tr className="bg-muted/40 font-medium">
                <td className="bg-muted sticky left-0 text-left">区间合计</td>
                <Counts row={group.summary} split={split} />
              </tr>
              {group.byMonth.map((row) => (
                <tr key={row.month} className={row.total === 0 ? "text-muted-foreground" : undefined}>
                  <td className="bg-card sticky left-0 text-left">{monthLabel(row.month)}</td>
                  <Counts row={row} split={split} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>
          所选月份没有{inspection && "有效"}
          {title}
        </Empty>
      )}
    </section>
  );
}

// 单站按原分组展示，跨站直接使用已按组织范围核对的横表行。
function stationRows(groups: Group[], project = ""): OrganizationRow[] {
  return groups.map((group) => ({
    key: group.taskType,
    productionDepartment: null,
    project,
    taskType: group.taskType,
    months: group.byMonth.map(({ month, total, byStatus, inProgressCount, withdrawnCount }) => ({
      withdrawnCount:
        group.taskType === "inspection" && group.summary.issuedCount !== undefined ? (withdrawnCount ?? 0) : undefined,
      month,
      total,
      archived: byStatus.archived,
      submitted: byStatus.submitted,
      inProgressCount,
    })),
  }));
}

function ExecutionChart({ rows }: { rows: OrganizationRow[] }) {
  const production = rows.filter((row) => row.taskType === "production");
  const inspection = rows.filter((row) => row.taskType === "inspection");
  const both = production.length > 0 && inspection.length > 0;
  const data = rows[0].months.map(({ month }, i) => {
    function sum(group: OrganizationRow[], field: "total" | "archived") {
      let count = 0;
      for (const row of group) {
        const value = row.months[i]?.[field];
        if (row.months[i]?.month !== month || !Number.isFinite(value)) return null;
        count += value;
      }
      return count;
    }
    return {
      label: `${Number(month.slice(-2))}月`,
      values: both ? [sum(production, "total"), sum(inspection, "total")] : [sum(rows, "total"), sum(rows, "archived")],
    };
  });
  const title = both ? "月度任务量" : `${names[rows[0].taskType]}完成情况`;
  if (data.length && data.every((point) => point.values.every((value) => value === 0))) {
    return (
      <p className="panel px-4 py-3 text-(length:--work-body)" role="status">
        {production.length > 0 && "生产任务 0 项"}
        {both && " · "}
        {inspection.length > 0 && "巡检有效任务 0 项"}
      </p>
    );
  }
  return (
    <StatisticsChart
      title={title}
      kind="bar"
      unit="项"
      series={both ? ["生产任务", "巡检有效任务"] : [inspection.length ? "有效任务" : "总任务", "已完成"]}
      data={data}
    />
  );
}

export function ExecutionGrid(
  props:
    | { rows: OrganizationRow[]; showType: boolean }
    | {
        groups: Group[];
        stationName: string;
        project: string;
      },
) {
  const showType = "showType" in props ? props.showType : true;
  const rows = "rows" in props ? props.rows : stationRows(props.groups, props.project);
  if (!rows.length) return <Empty>暂无项目部统计数据</Empty>;
  const months = rows[0].months;
  const headings = gridHeadings(rows);
  return (
    <>
      <ExecutionChart rows={rows} />
      <section className="panel min-w-0">
        <h2 className="panel-title px-4 py-2.5">各项目部逐月执行情况</h2>
        <div className="overflow-x-auto">
          <table className="data-table text-center tabular-nums [&_th]:text-center" aria-label="任务执行情况统计">
            <thead>
              <tr>
                <th rowSpan={2} scope="col">
                  生产部
                </th>
                <th rowSpan={2} scope="col" className="bg-muted sticky left-0 z-10 whitespace-normal">
                  项目部{showType && " / 任务类型"}
                </th>
                {months.map((row) => (
                  <th key={row.month} colSpan={headings.length} scope="colgroup" className="border-l">
                    {monthLabel(row.month)}
                  </th>
                ))}
              </tr>
              <tr>
                {months.map((row) => (
                  <Fragment key={row.month}>
                    {headings.map((title, i) => (
                      <th key={title} scope="col" className={i === 0 ? "border-l" : undefined}>
                        {title}
                      </th>
                    ))}
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <td className="max-w-[12em] min-w-[7em] wrap-anywhere whitespace-normal">
                    {row.productionDepartment ?? "未登记"}
                  </td>
                  <td
                    className="bg-card sticky left-0 z-10 max-w-[min(13rem,40vw)] min-w-[min(8rem,36vw)] wrap-anywhere whitespace-normal"
                    title={"stationName" in props ? props.stationName : undefined}
                  >
                    {row.project}
                    {showType && (
                      <span className="text-muted-foreground block text-(length:--work-label)">
                        {names[row.taskType]}
                      </span>
                    )}
                  </td>
                  {row.months.map((month) => (
                    <Fragment key={month.month}>
                      {monthCells(month, headings).map((value, j) => (
                        <td key={headings[j]} className={j === 0 ? "border-l" : undefined}>
                          {value === null ? null : number(value)}
                        </td>
                      ))}
                    </Fragment>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

export function ExecutionFields({ draft, setDraft }: { draft: Criteria; setDraft: (value: Criteria) => void }) {
  return (
    <>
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
      <div className={field}>
        <Label htmlFor="execution-year">统计年度</Label>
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
    </>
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

  const tables = data?.groups.map((group) => <MonthlyTable key={group.taskType} group={group} />);
  return (
    <div className="min-w-0 space-y-3">
      <div className="panel space-y-2 p-3">
        <QueryGrid layout="execution">
          <form
            id="execution-filters"
            aria-label="任务执行统计查询"
            className="col-span-full grid min-w-0 grid-cols-subgrid items-end gap-x-3 gap-y-2 @min-[820px]/query:col-span-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (invalid) return;
              setSelection(draft);
              // 快速切回同一组条件也只显示本次请求的结果。
              result.reload();
            }}
          >
            <ExecutionFields draft={draft} setDraft={setDraft} />
          </form>
          <div className="flex flex-wrap gap-2 @min-[820px]/query:justify-end">
            <Button type="submit" form="execution-filters" variant="outline" disabled={invalid}>
              查询
            </Button>
            {data && (
              <FileButton
                key={`${data.snapshot}:${changed}`}
                path={`${path}/export?${query}&snapshot=${data.snapshot}`}
                filename={`${station.id}-任务执行统计-${selection.year}年${selection.startMonth}至${selection.endMonth}月-${taskTypes[selection.taskType]}.csv`}
                disabled={changed || !data.groups.some((group) => group.summary.total || group.summary.withdrawnCount)}
              />
            )}
          </div>
        </QueryGrid>
        {invalid && (
          <p role="alert" className="text-destructive text-(length:--work-body)">
            起始月不能晚于截止月。
          </p>
        )}
        {changed && (
          <p className="text-muted-foreground text-(length:--work-label) tabular-nums" role="status">
            <span className="text-(--series-primary)">条件已改，仍显示上次查询。 </span>
            {executionRange(selection)}
          </p>
        )}
      </div>
      {!data && <Pending {...result} />}
      {data && <ExecutionChart rows={stationRows(data.groups)} />}
      {tables}
    </div>
  );
}
