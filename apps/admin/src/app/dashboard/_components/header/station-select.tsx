"use client";

import { Factory } from "lucide-react";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { stationOptions } from "@/lib/station-options";

import { useScope } from "../scope";

export function StationSelect() {
  const { station, stations, update, changeNotice } = useScope();
  const { sites, label, selectable } = stationOptions(stations);
  return (
    <Select
      value={station?.id ?? ""}
      onValueChange={(id) => {
        if (!changeNotice && selectable(id)) update({ stationId: id });
      }}
      disabled={!station || Boolean(changeNotice)}
    >
      <SelectTrigger
        aria-label="切换站点"
        title={changeNotice ?? (station && label(station))}
        className="workbench-station hover:bg-muted aria-expanded:bg-muted min-w-0 gap-1.5 border-transparent px-1.5 font-medium text-[length:var(--work-body)] shadow-none"
      >
        <Factory className="text-(--series-primary)" />
        <SelectValue placeholder="站点">
          <span className="truncate">{station && label(station)}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        position="popper"
        collisionPadding={8}
        className="w-[min(24rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)]"
      >
        <div className="text-muted-foreground border-b px-2 py-2 font-medium text-[length:var(--work-label)]">
          授权站点 · {sites.length}
        </div>
        {sites.map((site) => (
          <SelectItem
            key={site.id}
            value={site.id}
            disabled={!selectable(site.id)}
            title={label(site)}
            textValue={label(site)}
            className="data-[state=checked]:text-primary min-h-[40px] text-[length:var(--work-body)] *:last:min-w-0 *:last:flex-1 *:last:flex-wrap *:last:justify-between data-[state=checked]:bg-(--row-selected)"
          >
            <span className="min-w-0 flex-[1_1_8rem] wrap-anywhere whitespace-normal">{label(site)}</span>
            <span className="text-muted-foreground text-[length:var(--work-label)] tabular-nums">
              {site.capacityMW} MW
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
