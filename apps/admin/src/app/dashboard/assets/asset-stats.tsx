import { Box, CircleAlert, Cpu, MapPin } from "lucide-react";

import { number } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import { type Area, flattenAreas, type ModelClass, type Stats } from "./assets";
import { classLabels } from "./class-catalog";

function Distribution({
  label,
  counts,
  total,
  labels,
}: {
  label: string;
  counts: Record<string, number>;
  total: number;
  labels?: { id: string; name: string }[];
}) {
  return (
    <section className="min-w-0 space-y-3 p-4">
      <h3 className="panel-title">{label}</h3>
      <dl className="space-y-3 text-(length:--work-body) tabular-nums">
        {Object.entries(counts)
          .sort((a, b) => b[1] - a[1])
          .map(([key, count]) => {
            const share = `${number((count * 100) / total)}%`;
            return (
              <div key={key} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-1">
                <dt className="[overflow-wrap:anywhere]">{labels?.find((item) => item.id === key)?.name ?? key}</dt>
                <dd>
                  {count} 台 <span className="text-muted-foreground ml-1 text-(length:--work-note)">{share}</span>
                </dd>
                <dd aria-hidden className="bg-muted col-span-full h-1.5 overflow-hidden rounded-full">
                  <div className="h-full rounded-full bg-(--series-primary)" style={{ width: share }} />
                </dd>
              </div>
            );
          })}
      </dl>
    </section>
  );
}

export function AssetStats({ stats, root, classes }: { stats: Stats; root: Area; classes: ModelClass[] }) {
  const { station } = useStation();
  const display = classLabels(classes);
  const metrics = [
    { label: "设备总数", count: stats.total, detail: `${Object.keys(stats.byType).length} 类设备`, icon: Cpu },
    { label: "告警设备", count: stats.byStatus.warning, detail: `${stats.byStatus.normal} 台正常`, icon: CircleAlert },
    {
      label: "部件总数",
      count: stats.componentCount,
      detail: `${Object.keys(stats.byModel).length} 种设备型号`,
      icon: Box,
    },
    {
      label: "已标注",
      count: stats.marked,
      detail: `${stats.unmarked} 台未标注 · ${stats.locked} 台已锁定`,
      icon: MapPin,
    },
  ];
  return (
    <>
      <div className="flex flex-wrap gap-x-5 gap-y-1 border-t px-4 py-3 text-(length:--work-body)">
        <span className="min-w-0 font-medium wrap-anywhere">{station.name}</span>
        <span>能源类型　{stats.energyType ?? "—"}</span>
        <span>业主　{stats.owner ?? "—"}</span>
        <span>全站装机　{number(stats.capacityMW)} MW</span>
      </div>
      <dl className="grid grid-cols-2 border-y @3xl:grid-cols-4">
        {metrics.map(({ label, count, detail, icon: Icon }) => (
          <div
            key={label}
            className="min-w-0 space-y-1 p-4 wrap-anywhere not-last:border-r @max-3xl:nth-[-n+2]:border-b @max-3xl:nth-[2]:border-r-0"
          >
            <dt className="text-muted-foreground flex items-center gap-2 text-(length:--work-note)">
              <Icon className="size-4" />
              {label}
            </dt>
            <dd className="text-2xl font-semibold tracking-tight tabular-nums">{count}</dd>
            <dd className="text-muted-foreground text-(length:--work-note)">{detail}</dd>
          </div>
        ))}
      </dl>
      {stats.total > 0 ? (
        <div
          className={
            stats.byModelClass
              ? "grid divide-y @xl:grid-cols-2 @4xl:grid-cols-4 @4xl:divide-x @4xl:divide-y-0"
              : "grid divide-y @3xl:grid-cols-3 @3xl:divide-x @3xl:divide-y-0"
          }
        >
          <Distribution label="设备类型" counts={stats.byType} total={stats.total} />
          <Distribution label="直属区域" counts={stats.byArea} total={stats.total} labels={flattenAreas(root)} />
          {stats.byModelClass && (
            <Distribution
              label="直属模型分类"
              counts={stats.byModelClass}
              total={stats.total}
              labels={classes.map((item) => ({
                id: item.id,
                name: item.custom ? `${item.type} / ${display(item)}` : display(item),
              }))}
            />
          )}
          <Distribution label="设备型号" counts={stats.byModel} total={stats.total} />
        </div>
      ) : (
        <Empty>没有符合条件的设备</Empty>
      )}
      <p className="text-muted-foreground border-t px-4 py-3 text-(length:--work-note)">
        仅计筛选内设备，按直属区域{stats.byModelClass && "和直属模型分类"}归类。
      </p>
    </>
  );
}
