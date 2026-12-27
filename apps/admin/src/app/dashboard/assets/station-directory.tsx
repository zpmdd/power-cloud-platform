import { type ReactNode, useId, useState } from "react";

import { Check, ChevronRight, MapPinned } from "lucide-react";

import { regionLabels, stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { groupStations } from "./station-regions";

function RegionBranch({
  label,
  count,
  active,
  children,
}: {
  label: string;
  count: number;
  active: boolean;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(active);
  const id = useId();
  return (
    <li>
      <button
        type="button"
        className="hover:bg-muted flex w-full items-center gap-1.5 rounded-md px-1 py-1.5 text-left"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        <ChevronRight aria-hidden className={expanded ? "size-3.5 shrink-0 rotate-90" : "size-3.5 shrink-0"} />
        <span className="flex-1 [overflow-wrap:anywhere]">{label}</span>
        <span className="text-muted-foreground text-xs tabular-nums">{count} 站</span>
      </button>
      <ul id={id} hidden={!expanded} className="ml-2.5 border-l pl-1">
        {children}
      </ul>
    </li>
  );
}

export function StationDirectory({
  blocked,
  title = "电站概览",
  onCurrent,
  pick,
  selected,
  children,
}: {
  blocked?: string;
  title?: string;
  onCurrent?: () => void;
  pick?: (id: string) => void;
  selected?: string;
  children?: ReactNode;
}) {
  const { station, stations, update, changeNotice } = useStation();
  const [expanded, setExpanded] = useState(Boolean(pick ?? children));
  const [openStation, setOpenStation] = useState(true);
  const id = useId();
  const tree = groupStations(stations);
  const guard = blocked ?? changeNotice;
  const options = stationOptions(stations);
  const currentSelected = pick ? selected === station.id : true;
  function entry(site: typeof station, name: string) {
    const current = site.id === station.id;
    const active = current && currentSelected;
    return (
      <li key={site.id}>
        <div className="flex items-center">
          {current && children && pick && (
            <button
              type="button"
              className="hover:bg-muted rounded p-1"
              aria-expanded={openStation}
              aria-label={`${openStation ? "折叠" : "展开"}${name}`}
              onClick={() => setOpenStation(!openStation)}
            >
              <ChevronRight aria-hidden className={openStation ? "size-3.5 rotate-90" : "size-3.5"} />
            </button>
          )}
          <button
            type="button"
            className="hover:bg-muted flex min-w-0 flex-1 items-start gap-1.5 rounded-md px-1.5 py-2 text-left disabled:cursor-default disabled:opacity-75 aria-pressed:bg-(--series-primary)/10 aria-pressed:text-(--series-primary)"
            aria-pressed={active}
            title={guard}
            disabled={Boolean(guard) || !options.selectable(site.id) || (current && !onCurrent && !pick)}
            onClick={() => {
              if (guard) return;
              if (pick) {
                setOpenStation(true);
                pick(site.id);
              } else if (current) onCurrent?.();
              else update({ stationId: site.id });
            }}
          >
            <span className="flex-1 [overflow-wrap:anywhere]">{name}</span>
            {active && <Check aria-hidden className="mt-0.5 size-3.5 shrink-0" />}
          </button>
        </div>
        {current && <div hidden={!openStation}>{children}</div>}
      </li>
    );
  }
  if (pick && (tree.kind !== "ready" || !station.region)) {
    return (
      <div className="text-sm">
        <h2 className="panel-title mr-8 @5xl/assets:mr-16">{title}</h2>
        <p className="text-muted-foreground text-xs">地区资料未提供或有冲突，请直接选择电站。</p>
        <ul>{options.sites.map((site) => entry(site, options.label(site)))}</ul>
      </div>
    );
  }
  if (tree.kind === "legacy") return children ?? null;
  if (tree.kind === "conflict" || !station.region) {
    return (
      <>
        <p className="text-muted-foreground mt-2 text-xs">地区资料不完整或有冲突，请直接选择电站。</p>
        {children}
      </>
    );
  }

  const current = station.region;
  const provinceLabel = regionLabels(tree.provinces);
  return (
    <div className="mt-2 text-[0.8125rem]">
      <button
        type="button"
        className="hover:bg-muted flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left data-[picker=true]:pr-9 @5xl/assets:data-[picker=true]:pr-16"
        data-picker={Boolean(pick)}
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        <MapPinned aria-hidden className="text-muted-foreground size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{title}</span>
          {(!pick || selected) && (
            <span className="text-muted-foreground block text-xs [overflow-wrap:anywhere]">
              {current.province.name} / {current.city.name}
            </span>
          )}
        </span>
        <ChevronRight aria-hidden className={expanded ? "size-4 shrink-0 rotate-90" : "size-4 shrink-0"} />
      </button>
      <ul
        id={id}
        hidden={!expanded}
        aria-label="按地区选站"
        className={children ? "mt-1 @max-5xl:max-h-72 @max-5xl:overflow-y-auto" : "mt-1 max-h-72 overflow-y-auto"}
      >
        {tree.provinces.map((province) => {
          const active = (!pick || Boolean(selected)) && province.id === current.province.id;
          const cities = Array.from(province.cities.values());
          const cityLabel = regionLabels(cities);
          return (
            <RegionBranch key={province.id} label={provinceLabel(province)} count={province.count} active={active}>
              {cities.map((city) => (
                <RegionBranch
                  key={city.id}
                  label={cityLabel(city)}
                  count={city.stations.length}
                  active={active && city.id === current.city.id}
                >
                  {city.stations.map((site) => entry(site, options.label(site)))}
                </RegionBranch>
              ))}
            </RegionBranch>
          );
        })}
      </ul>
    </div>
  );
}
