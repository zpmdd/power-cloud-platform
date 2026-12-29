import { useMemo, useState } from "react";

import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOperation } from "@/hooks/use-resource";
import { ApiError } from "@/lib/api";
import type { Role, Station } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { csvCell } from "../reports/owner-data";
import { Choice } from "./controls";

export function useYearQuery<T extends Record<string, string>>(extras: T, { optionalYear = false } = {}) {
  const { stations, month, role, actorId } = useStation();
  const options = useMemo(() => stationOptions(stations), [stations]);
  const initial = { ...extras, station: "", year: optionalYear ? "" : month.slice(0, 4) };
  const [filters, setFilters] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [revision, setRevision] = useState(0);
  const dirty = JSON.stringify(draft) !== JSON.stringify(filters);
  const sites = useMemo(
    () => options.sites.filter((s) => options.selectable(s.id) && (!filters.station || filters.station === s.id)),
    [options, filters.station],
  );
  function reload() {
    setRevision((n) => n + 1);
  }
  function apply(next: typeof filters) {
    setDraft(next);
    setFilters(next);
    reload();
  }
  const fields = (
    <>
      <div data-energy-field="">
        <span>电站名称</span>
        <Choice
          label="电站名称"
          value={draft.station || "*"}
          options={{
            "*": "全部授权电站",
            ...Object.fromEntries(
              options.sites.filter((s) => options.selectable(s.id)).map((s) => [s.id, options.label(s)]),
            ),
          }}
          change={(station) => setDraft({ ...draft, station: station === "*" ? "" : station })}
        />
      </div>
      <div data-energy-field="">
        <span>年度</span>
        <Input
          aria-label="年度"
          className="h-8 w-24"
          inputMode="numeric"
          pattern="[1-9][0-9]{3}"
          maxLength={4}
          required={!optionalYear}
          placeholder={optionalYear ? "请选择年" : undefined}
          title={optionalYear ? "输入四位年度，留空查看全部年度" : "请输入四位年度"}
          value={draft.year}
          onChange={(event) => setDraft({ ...draft, year: event.target.value })}
        />
      </div>
    </>
  );
  return {
    key: JSON.stringify([role, actorId, sites, filters, revision]),
    draft,
    setDraft,
    filters,
    sites,
    label: options.label,
    fields,
    dirty,
    reload,
    tools: {
      reset: () => apply(initial),
      refresh: reload,
      onSearch: () => apply(draft),
      filtering: JSON.stringify(initial) !== JSON.stringify(filters) || dirty,
    },
  };
}

export function YearExport<T>({
  name,
  rows,
  sites,
  read,
  query,
  reports,
  headers,
  disabled,
}: {
  name: string;
  rows: (string | number | null)[][];
  sites: Station[];
  read: (site: Station, role: Role, signal: AbortSignal, query: string) => Promise<T>;
  query: string;
  reports: T[];
  headers: string[];
  disabled: boolean;
}) {
  const { role } = useStation();
  const { busy, failure, execute } = useOperation({ readOnly: true });
  function save() {
    void execute(
      async (signal) => {
        const current = await Promise.all(sites.map((site) => read(site, role, signal, query)));
        if (current.some((report, i) => JSON.stringify(report) !== JSON.stringify(reports[i])))
          throw new ApiError("数据已变化，请重新搜索后导出。", 409);
        const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
        return new Blob(["\uFEFF", csv, "\r\n"], { type: "text/csv;charset=utf-8" });
      },
      (file) => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(file);
        link.download = `电力云平台-${name}-虚构.csv`;
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        link.click();
      },
    );
  }
  return (
    <>
      <Button size="sm" variant="outline" disabled={disabled || !rows.length || busy} onClick={save}>
        <Download />
        {busy ? "正在核对…" : "导出"}
      </Button>
      <Failure failure={failure} />
    </>
  );
}
