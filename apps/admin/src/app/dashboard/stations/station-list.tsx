"use client";

import { useRouter } from "next/navigation";

import { ArrowRight, Factory, Monitor } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import { type Energy, number, reconcile, roles, type Station } from "@/lib/power";

import { ExportButton, MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";

function StationCard({ site }: { site: Station }) {
  const { role, station, month, update } = useStation();
  const { data, error, reload } = useResource<Energy>(role, stationPath(site.id, `energy?month=${month}`));
  const selected = station.id === site.id;
  const router = useRouter();
  function go(path: string) {
    update({ stationId: site.id });
    router.push(path);
  }
  const rate = data ? reconcile(data).rate : null;
  return (
    <section className="panel flex flex-col" aria-label={site.name}>
      <div className="flex items-center gap-3 border-b p-4 @xl:px-5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-(--series-primary)">
          <Factory className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="panel-title">{site.name}</h2>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {site.id} · 装机 {number(site.capacityMW)} MW
          </p>
        </div>
        {selected && (
          <span className="ml-auto shrink-0 rounded-md bg-blue-500/10 px-2 py-1 text-xs text-(--series-primary)">
            当前站点
          </span>
        )}
      </div>
      <div className="grow p-4 @xl:px-5">
        {!data && <Pending error={error} reload={reload} />}
        {data && !data.days.length && <Empty>本月暂无生产日报</Empty>}
        {data && data.days.length > 0 && (
          <div className="space-y-4">
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                <div className="text-muted-foreground text-xs">月发电量 (kWh)</div>
                <div className="mt-1 text-xl font-semibold tabular-nums">{number(data.actualKwh)}</div>
              </div>
              <div className="text-right">
                <div className="text-muted-foreground text-xs">计划完成率</div>
                <div className="mt-1 text-xl font-semibold text-(--series-primary) tabular-nums">
                  {rate === null ? "—" : `${rate.toFixed(2)}%`}
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                <div
                  className="h-full rounded-full bg-(--series-primary)"
                  style={{ width: `${Math.min(rate ?? 0, 100)}%` }}
                />
              </div>
              <div className="text-muted-foreground flex flex-wrap justify-between gap-2 text-xs">
                <span>{data.days.length} 份日报</span>
                <span>计划 {number(data.planKwh)} kWh</span>
              </div>
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t p-4 @xl:px-5">
        <Button variant="outline" onClick={() => go("/dashboard/devices")}>
          查看设备 <ArrowRight />
        </Button>
        <Button variant="ghost" onClick={() => go("/dashboard/energy")}>
          月度对账
        </Button>
        {role === "manager" && !localIdentity && (
          <Button asChild variant="outline">
            <a
              href={`http://127.0.0.1:5173/?station=${encodeURIComponent(site.id)}&month=${encodeURIComponent(month)}`}
              rel="noopener noreferrer"
              target="_blank"
              aria-label={`打开${site.name}大屏`}
            >
              <Monitor />
              电站大屏
            </a>
          </Button>
        )}
        <div className="ml-auto">
          <ExportButton site={site.id} disabled={!data?.days.length} />
        </div>
      </div>
    </section>
  );
}

export function StationList() {
  const { stations, role, reload } = useStation();
  const total = stations.reduce((sum, site) => sum + site.capacityMW, 0);
  return (
    <div className="space-y-5">
      <PageHeading
        title="站点档案"
        detail={`${roles[role].name} · 已授权 ${stations.length} 站 · 总装机 ${number(total)} MW`}
        reload={reload}
      >
        <MonthSelect />
      </PageHeading>
      <div className="grid gap-4 @3xl:grid-cols-2">
        {stations.map((site) => (
          <StationCard key={site.id} site={site} />
        ))}
      </div>
    </div>
  );
}
