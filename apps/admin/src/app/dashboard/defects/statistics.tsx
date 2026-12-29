import { Archive, ChartBar, ChevronDown, ClipboardCheck, CornerUpLeft, Wrench } from "lucide-react";

import { number } from "@/lib/power";

import { Empty } from "../_components/state";
import { StatisticsChart } from "../_components/statistics-chart";
import {
  type Category,
  categoryLabel,
  type Defect,
  type DrillField,
  elapsedRanges,
  elapsedText,
  type Stats,
  shutdownStates,
  statuses,
} from "./defects";
import { localTimeText } from "./elapsed";

const icons = { reported: Wrench, submitted: ClipboardCheck, returned: CornerUpLeft, archived: Archive };

export function ReportedChart({ records }: { records: Pick<Defect, "reportedAt">[] }) {
  const dates = records.map(({ reportedAt }) => localTimeText(reportedAt)?.slice(0, 10)).filter((day) => day != null);
  const unknown = records.length - dates.length;
  if (!dates.length) return unknown ? <Empty>报缺时间不明，无法按日期统计</Empty> : null;
  const month = dates[0].slice(0, 7);
  const monthly = dates.some((day) => !day.startsWith(month));
  const buckets = new Map<string, number>();
  for (const date of dates) {
    const label = monthly ? date.slice(0, 7) : date;
    buckets.set(label, (buckets.get(label) ?? 0) + 1);
  }
  const data = Array.from(buckets, ([label, count]) => ({ label, values: [count] }));
  data.sort((a, b) => a.label.localeCompare(b.label));
  return (
    <div className="min-w-0 border-t [&>figure]:rounded-none [&>figure]:border-0">
      <StatisticsChart
        title={monthly ? "报缺月份分布（东八区）" : `${month} 报缺日分布（东八区）`}
        unit="条"
        kind={buckets.size === 1 ? "horizontal" : "bar"}
        data={data}
        series={["报缺工单"]}
        description={unknown ? `报缺时间不明 ${number(unknown)} 条，未计入图表` : undefined}
      />
    </div>
  );
}

type DrillProps = {
  filters: Record<DrillField, string>;
  drill: (field: DrillField, value: string) => void;
};

function Breakdown({
  title,
  field,
  counts,
  total,
  names,
  filters,
  drill,
}: DrillProps & {
  title: string;
  field: DrillField;
  counts: Record<string, number>;
  total: number;
  names?: Map<string, string>;
}) {
  const rows = Object.entries(counts);
  if (field !== "elapsed" && field !== "recovery" && field !== "shutdown") rows.sort((a, b) => b[1] - a[1]);
  return (
    <div className="min-w-0 space-y-1.5">
      <h3 className="panel-title">{title}</h3>
      <ul className="max-h-64 overflow-y-auto">
        {rows.map(([id, count]) => {
          // 空值对应历史记录中缺失的字段，不能当作“清空筛选”按钮。
          const original = names?.get(id) ?? id;
          const trimmed = id.trim();
          const readOnly = !trimmed || trimmed !== id;
          const active = !readOnly && filters[field] === id;
          const missing = "未记录（仅统计）";
          let label = original === missing ? `「${original}」` : original;
          if (!trimmed) label = missing;
          else if (readOnly) label = `「${original}」含首尾空白（仅统计）`;
          return (
            <li key={id}>
              <button
                type="button"
                disabled={readOnly || (!active && count === 0)}
                aria-pressed={active}
                className="hover:bg-muted/60 w-full space-y-1.5 rounded-md p-2 text-left focus-visible:-outline-offset-2 disabled:opacity-60 aria-pressed:bg-(--row-selected)"
                onClick={readOnly ? undefined : () => drill(field, id)}
              >
                <span className="flex justify-between gap-2 text-(length:--work-body)">
                  <span className="[overflow-wrap:anywhere]">{label}</span>
                  <span className="shrink-0 tabular-nums">{number(count)} 条</span>
                </span>
                <span className="bg-muted block h-1.5 overflow-hidden rounded-full" aria-hidden>
                  <span
                    className={active ? "block h-full bg-(--series-secondary)" : "block h-full bg-(--series-primary)"}
                    style={{ width: `${(count / total) * 100}%` }}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function DurationBreakdown({
  field,
  counts,
  average,
  ...common
}: DrillProps & {
  field: "elapsed" | "recovery";
  total: number;
  counts: NonNullable<Stats["byElapsed"]>;
  average?: number | null;
}) {
  const recovery = field === "recovery";
  const known = counts.lt1h + counts["1to24h"] + counts.gte24h;
  return (
    <>
      <Breakdown
        {...common}
        field={field}
        title={recovery ? "按发现至恢复历时" : "按流程耗时"}
        counts={counts}
        names={new Map(Object.entries(elapsedRanges))}
      />
      <div className="space-y-2">
        <h3 className="panel-title">{recovery ? "发现至记录恢复" : "报缺至归档"}</h3>
        <button
          type="button"
          disabled={!known && common.filters[field] !== "known"}
          onClick={() => common.drill(field, "known")}
          aria-pressed={common.filters[field] === "known"}
          className="hover:bg-muted/60 flex w-full flex-wrap items-center justify-between gap-2 rounded-md p-2 text-left text-sm aria-pressed:bg-(--row-selected)"
        >
          <span className="text-(--series-primary)">
            {recovery ? "历时" : "耗时"}已知 {number(known)} 条
          </span>
          <span className="font-medium tabular-nums">平均 {elapsedText(average)}</span>
        </button>
      </div>
    </>
  );
}

export function Statistics({
  stats,
  categories,
  records,
  filters,
  drill,
  emptyMessage,
  expanded,
  onExpand,
}: DrillProps & {
  stats: Stats;
  categories: Category[];
  records: Defect[];
  emptyMessage: string;
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
}) {
  const common = { total: stats.total, filters, drill };
  const statusKeys = Object.keys(statuses) as (keyof typeof statuses)[];
  const unknown = stats.total - statusKeys.reduce((sum, key) => sum + stats.byStatus[key], 0);
  const names = new Map(categories.map((category) => [category.id, categoryLabel(category)]));
  const equipment = new Map<string, string>();
  for (const item of records) {
    if (item.deviceId) equipment.set(item.deviceId, item.deviceName);
  }
  return (
    <section className="panel" aria-label="缺陷统计">
      <div className="grid grid-cols-2 @3xl:grid-cols-4">
        {statusKeys.map((key) => {
          const Icon = icons[key];
          const active = filters.status === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => drill("status", key)}
              disabled={!active && stats.byStatus[key] === 0}
              className="enabled:hover:bg-muted/60 flex flex-wrap items-center justify-between gap-2 px-4 py-3 not-last:border-r focus-visible:-outline-offset-2 aria-pressed:bg-(--row-selected) @max-3xl:nth-[-n+2]:border-b @max-3xl:nth-[2]:border-r-0 @xl:px-5"
            >
              <span className="text-muted-foreground flex items-center gap-2 text-(length:--work-body)">
                <Icon className="size-4" />
                {statuses[key]}
              </span>
              <span className="text-xl font-semibold tracking-tight tabular-nums">{number(stats.byStatus[key])}</span>
            </button>
          );
        })}
      </div>
      <details className="group border-t" open={expanded} onToggle={(event) => onExpand(event.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-2.5 text-(length:--work-body) @xl:px-5">
          <ChartBar className="size-4 text-(--series-primary)" />
          <span className="font-medium">缺陷统计</span>
          <span className="text-muted-foreground tabular-nums">
            当前筛选共 {number(stats.total)} 条 ·{" "}
            {unknown > 0
              ? `已归档 ${number(stats.byStatus.archived)} 条 · 状态不明 ${number(unknown)} 条（仅统计）`
              : `未归档 ${number(stats.open)} 条`}
            {stats.byElapsed && <> · 平均流程耗时 {elapsedText(stats.averageElapsedSeconds)}</>}
            {stats.byRecovery && <> · 发现至记录恢复平均 {elapsedText(stats.averageRecoverySeconds)}</>}
          </span>
          <span className="ml-auto inline-flex items-center gap-1 text-(--series-primary)">
            分组明细
            <ChevronDown className="size-4 group-open:rotate-180" />
          </span>
        </summary>
        {expanded && stats.total > 0 && <ReportedChart records={records} />}
        {stats.total === 0 ? (
          <Empty>{emptyMessage}</Empty>
        ) : (
          <div className="grid gap-x-6 gap-y-4 border-t p-4 @xl:px-5 @2xl:grid-cols-2">
            <Breakdown {...common} field="deviceType" title="按设备类型" counts={stats.byDeviceType} />
            <Breakdown {...common} field="categoryId" title="按缺陷类别" counts={stats.byCategory} names={names} />
            {stats.byDevice && (
              <Breakdown {...common} field="deviceId" title="按设备" counts={stats.byDevice} names={equipment} />
            )}
            {stats.byShutdown && (
              <Breakdown
                {...common}
                field="shutdown"
                title="按报缺时停机情况"
                counts={stats.byShutdown}
                names={new Map(Object.entries(shutdownStates))}
              />
            )}
            {stats.byElapsed && (
              <DurationBreakdown
                {...common}
                field="elapsed"
                counts={stats.byElapsed}
                average={stats.averageElapsedSeconds}
              />
            )}
            {stats.byRecovery && (
              <DurationBreakdown
                {...common}
                field="recovery"
                counts={stats.byRecovery}
                average={stats.averageRecoverySeconds}
              />
            )}
            <details className="space-y-1 text-(length:--work-body) @2xl:col-span-2">
              <summary className="w-fit cursor-pointer text-(--series-primary)">分组口径</summary>
              <p>退回重报只计一次。工单记录不改变设备状态，处理历时不代表停机时长。</p>
              {stats.byElapsed && <p>流程耗时按报缺至归档的有效时段计算。</p>}
              {stats.byRecovery && <p>恢复历时取待审核、已归档工单本次提交的有效时段。</p>}
            </details>
          </div>
        )}
      </details>
    </section>
  );
}
