import { Archive, ChartBar, ChevronDown, ClipboardCheck, CornerUpLeft, Wrench } from "lucide-react";

import { number } from "@/lib/power";

import { Empty } from "../_components/state";
import { type Category, type Stats, statuses } from "./defects";

const icons = { reported: Wrench, submitted: ClipboardCheck, returned: CornerUpLeft, archived: Archive };

function Breakdown({
  title,
  counts,
  total,
  names,
}: {
  title: string;
  counts: Record<string, number>;
  total: number;
  names?: Map<string, string>;
}) {
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="space-y-3">
        {Object.entries(counts)
          .sort((a, b) => b[1] - a[1])
          .map(([id, count]) => (
            <li key={id} className="space-y-1.5">
              <div className="flex justify-between gap-2 text-[0.8125rem]">
                <span>{names?.get(id) ?? id}</span>
                <span className="tabular-nums">{number(count)} 条</span>
              </div>
              <div className="bg-muted h-1.5 overflow-hidden rounded-full" aria-hidden>
                <div
                  className={names ? "h-full bg-(--series-secondary)" : "h-full bg-(--series-primary)"}
                  style={{ width: `${(count / total) * 100}%` }}
                />
              </div>
            </li>
          ))}
      </ul>
    </div>
  );
}

export function Statistics({ stats, categories }: { stats: Stats; categories: Category[] }) {
  const names = new Map(categories.map((category) => [category.id, `${category.deviceType} · ${category.name}`]));
  return (
    <section className="panel" aria-label="缺陷统计">
      <dl className="grid grid-cols-2 @3xl:grid-cols-4">
        {(Object.keys(statuses) as (keyof typeof statuses)[]).map((key) => {
          const Icon = icons[key];
          return (
            <div
              key={key}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 not-last:border-r @max-3xl:nth-[-n+2]:border-b @max-3xl:nth-[2]:border-r-0 @xl:px-5"
            >
              <dt className="text-muted-foreground flex items-center gap-2 text-[0.8125rem]">
                <Icon className="size-4" />
                {statuses[key]}
              </dt>
              <dd className="text-xl font-semibold tracking-tight tabular-nums">{number(stats.byStatus[key])}</dd>
            </div>
          );
        })}
      </dl>
      <details className="group border-t">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-2.5 text-[0.8125rem] @xl:px-5">
          <ChartBar className="size-4 text-(--series-primary)" />
          <span className="font-medium">缺陷统计</span>
          <span className="text-muted-foreground text-xs tabular-nums">
            当前筛选共 {number(stats.total)} 条 · 未归档 {number(stats.open)} 条
          </span>
          <span className="ml-auto inline-flex items-center gap-1 text-xs text-(--series-primary)">
            按设备类型与缺陷类别查看
            <ChevronDown className="size-4 group-open:rotate-180" />
          </span>
        </summary>
        {stats.total === 0 ? (
          <Empty>当前筛选范围内没有缺陷记录。</Empty>
        ) : (
          <div className="grid gap-x-6 gap-y-3 p-4 pt-1 @xl:px-5 @2xl:grid-cols-2">
            <p className="text-muted-foreground text-xs @2xl:col-span-2">
              每条缺陷按当前状态计一次，退回重报不重复计数。月份按东八区报缺时间划分。
            </p>
            <Breakdown title="按设备类型" counts={stats.byDeviceType} total={stats.total} />
            <Breakdown title="按缺陷类别" counts={stats.byCategory} total={stats.total} names={names} />
          </div>
        )}
      </details>
    </section>
  );
}
