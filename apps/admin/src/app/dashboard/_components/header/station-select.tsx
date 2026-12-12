"use client";

import { ChevronRight, Factory } from "lucide-react";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { stationOptions } from "@/lib/station-options";

import { useScope } from "../scope";
import { useMenuWorkspace } from "../workspace/menu-application";

export function StationSelect() {
  const { station, stations, update, changeNotice } = useScope();
  const { sites, label, selectable } = stationOptions(stations);
  const { current } = useMenuWorkspace();
  return (
    <>
      {current?.group && (
        <span className="text-muted-foreground hidden shrink-0 items-center gap-2 text-[0.8125rem] lg:flex">
          {current.group}
          <ChevronRight className="size-3.5" />
        </span>
      )}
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
          className="hover:bg-muted min-w-0 gap-1 border-none px-1.5 text-[0.8125rem] font-medium shadow-none sm:gap-2"
        >
          <Factory className="hidden text-(--series-primary) sm:block" />
          <SelectValue placeholder="站点">
            <span className="truncate">{station && label(station)}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" collisionPadding={8} className="max-w-[min(26rem,90vw)]">
          <div className="text-muted-foreground px-2 py-1.5 text-xs">授权站点 · {sites.length}</div>
          {sites.map((site) => (
            <SelectItem
              key={site.id}
              value={site.id}
              disabled={!selectable(site.id)}
              title={label(site)}
              className="[overflow-wrap:anywhere]"
            >
              {label(site)} <span className="text-muted-foreground text-xs">{site.capacityMW} MW</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
