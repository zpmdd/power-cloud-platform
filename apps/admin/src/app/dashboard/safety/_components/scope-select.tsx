import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../../_components/scope";

export function ProjectSelect({
  value,
  projects,
  change,
  label = "项目部",
}: {
  value: string;
  projects: string[];
  change: (name: string) => void;
  label?: string;
}) {
  const title = value ? `「${value}」` : "全部项目部";
  return (
    <Select value={value ? `#${value}` : "*"} onValueChange={(item) => change(item === "*" ? "" : item.slice(1))}>
      <SelectTrigger className="max-w-48 *:data-[slot=select-value]:min-w-0" aria-label={label} title={title}>
        <SelectValue>
          <span className="truncate whitespace-pre">{title}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
        <SelectItem value="*" title="全部项目部">
          全部项目部
        </SelectItem>
        {projects.map((name) => (
          <SelectItem
            key={name}
            value={`#${name}`}
            textValue={name}
            title={`「${name}」`}
            className="wrap-anywhere whitespace-pre-wrap"
          >
            「{name}」
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function LedgerStation() {
  const { station, stations, update, changeNotice } = useStation();
  const { sites, label, selectable } = stationOptions(stations);
  return (
    <Select
      value={station.id}
      disabled={!!changeNotice}
      onValueChange={(id) => {
        if (!changeNotice && selectable(id)) update({ stationId: id });
      }}
    >
      <SelectTrigger aria-label="电站名称" className="max-w-56" title={changeNotice ?? label(station)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {sites.map((site) => (
          <SelectItem key={site.id} value={site.id} disabled={!selectable(site.id)}>
            {label(site)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
