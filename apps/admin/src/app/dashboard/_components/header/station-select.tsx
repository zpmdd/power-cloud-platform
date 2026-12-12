"use client";

import { ChevronRight, Factory } from "lucide-react";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { useScope } from "../scope";
import { pageFor } from "../workspace/navigation";
import { useWorkspace } from "../workspace/workspace";

export function StationSelect() {
  const { station, stations, update, changeNotice } = useScope();
  const { path } = useWorkspace();
  return (
    <>
      <span className="text-muted-foreground hidden shrink-0 items-center gap-2 text-[0.8125rem] lg:flex">
        {pageFor(path)?.group}
        <ChevronRight className="size-3.5" />
      </span>
      <Select
        value={station?.id ?? ""}
        onValueChange={(id) => update({ stationId: id })}
        disabled={!station || Boolean(changeNotice)}
      >
        <SelectTrigger
          aria-label="切换站点"
          title={changeNotice}
          className="hover:bg-muted min-w-0 gap-1 border-none px-1.5 text-[0.8125rem] font-medium shadow-none sm:gap-2"
        >
          <Factory className="hidden text-(--series-primary) sm:block" />
          <SelectValue placeholder="站点">
            <span className="truncate">{station?.name}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" collisionPadding={8}>
          <div className="text-muted-foreground px-2 py-1.5 text-xs">授权站点 · {stations.length}</div>
          {stations.map((site) => (
            <SelectItem key={site.id} value={site.id}>
              {site.name} <span className="text-muted-foreground text-xs">{site.capacityMW} MW</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
