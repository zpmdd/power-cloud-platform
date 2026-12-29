import { useId } from "react";

import { ChevronDown, RotateCcw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Station } from "@/lib/power";

import {
  defaultFilters,
  type Filters,
  fieldValue,
  profileFields,
  type SiteProfile,
  stationsForOwner,
  statusNames,
  tableFields,
} from "./profile";

function ExactChoice({
  label,
  all = label,
  value,
  options,
  change,
  loading,
  className = "min-w-32",
}: {
  label: string;
  all?: string;
  value: string;
  options: Map<string, string>;
  change: (value: string) => void;
  loading?: boolean;
  className?: string;
}) {
  // 分站档案尚未读齐时，缺少候选只表示等待，不回显旧名或放宽筛选。
  const missing = Boolean(value && !options.has(value));
  const waiting = loading && missing;
  const invalid = !loading && missing;
  const selected = value ? `item:${value}` : "all";
  const fallback = loading ? "" : "unavailable";
  return (
    <Select
      value={missing ? fallback : selected}
      onValueChange={(next) => {
        if (next === "all") change("");
        else if (next.startsWith("item:") && options.has(next.slice(5))) change(next.slice(5));
      }}
      disabled={value ? waiting : !options.size}
    >
      <SelectTrigger
        aria-label={`筛选${label}`}
        aria-invalid={invalid}
        aria-busy={waiting}
        title={options.get(value)}
        className={className}
      >
        <SelectValue placeholder={waiting ? "选项加载中…" : undefined} />
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectItem value="all">全部{all}</SelectItem>
        {invalid && (
          <SelectItem value="unavailable" disabled>
            {label}需重选
          </SelectItem>
        )}
        {Array.from(options, ([id, title]) => (
          <SelectItem key={id} value={`item:${id}`}>
            {title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function StationFilters({
  filters,
  stations,
  profiles,
  change,
  error,
  table = false,
  more = false,
  toggleMore,
  loading,
}: {
  filters: Filters;
  stations: Station[];
  profiles: SiteProfile[];
  change: (next: Filters) => void;
  error?: string;
  table?: boolean;
  more?: boolean;
  toggleMore?: () => void;
  loading?: boolean;
}) {
  const extraId = useId();
  const owners = new Map<string, string>();
  for (const { owner } of profiles) {
    if (typeof owner === "string" && owner.trim()) owners.set(owner, owner);
  }
  const owned = stationsForOwner(stations, profiles, filters.owner);
  const sites = new Map(owned.map((site) => [site.id, `${site.name} · ${site.id}`]));
  function chooseOwner(owner: string) {
    const eligible = stationsForOwner(stations, profiles, owner);
    const keep = eligible.some((site) => site.id === filters.stationId);
    change({ ...filters, owner, stationId: keep ? filters.stationId : "" });
  }
  function fieldChoice({ key, label }: (typeof tableFields)[number]) {
    const choices = new Map<string, string>();
    for (const profile of profiles) {
      const value = fieldValue(profile, key);
      choices.set(value, value === "未提供" ? `${label}未提供` : value);
    }
    return (
      <ExactChoice
        key={key}
        label={label}
        all={table ? label.slice(2) : label}
        value={filters[key] === "all" ? "" : filters[key]}
        options={choices}
        loading={loading}
        change={(value) => change({ ...filters, [key]: value || "all" })}
        className={table ? "w-full min-w-0" : undefined}
      />
    );
  }
  const ownerChoice = (
    <ExactChoice
      label="业主"
      value={filters.owner}
      options={owners}
      loading={loading}
      change={chooseOwner}
      className="w-full min-w-0"
    />
  );
  const siteChoice = (
    <ExactChoice
      label={table ? "电站名称" : "电站"}
      all="电站"
      value={filters.stationId}
      options={sites}
      loading={loading}
      change={(stationId) => change({ ...filters, stationId })}
      className="w-full min-w-0"
    />
  );
  if (table) {
    const count = tableFields.filter(({ key }) => filters[key] !== "all").length;
    return (
      <>
        <div data-fields="main">
          <div>
            <span>业主</span>
            {ownerChoice}
          </div>
          <div>
            <span>电站名称</span>
            {siteChoice}
          </div>
          <div>
            <span>关键字</span>
            <Input
              type="search"
              aria-label="关键字"
              placeholder="调度名称、地址、电压、容量"
              title="按调度名称、地址、电压等级、核定或实际容量（MW）查找"
              value={filters.keyword}
              onChange={(event) => change({ ...filters, keyword: event.target.value })}
            />
          </div>
          <div data-actions="">
            <Button type="submit" title="按当前条件查看结果">
              搜索
            </Button>
            <Button type="button" variant="outline" onClick={() => change(defaultFilters)}>
              重置
            </Button>
            <Button type="button" variant="ghost" aria-expanded={more} aria-controls={extraId} onClick={toggleMore}>
              {more ? "收起更多" : "更多条件"}
              {count > 0 && ` (${count})`}
              <ChevronDown className={more ? "rotate-180" : undefined} />
            </Button>
          </div>
        </div>
        <div data-fields="extra" id={extraId} hidden={!more}>
          {tableFields.map((field) => (
            <div key={field.key}>
              <span>{field.label}</span>
              {fieldChoice(field)}
            </div>
          ))}
        </div>
      </>
    );
  }
  return (
    <section aria-label="筛选授权站点" className="panel @container space-y-3 p-4">
      <div className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
        {ownerChoice}
        {siteChoice}
        <div className="relative min-w-0 @xl:col-span-2 @4xl:col-span-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
          <Input
            type="search"
            className="pl-8"
            aria-label="站点关键词"
            placeholder="站名、编号、项目部、业主或别名"
            value={filters.keyword}
            onChange={(event) => change({ ...filters, keyword: event.target.value })}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Select value={filters.status} onValueChange={(status) => change({ ...filters, status })}>
          <SelectTrigger aria-label="筛选档案状态" className="min-w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value="all">全部档案状态</SelectItem>
            {Object.entries(statusNames).map(([key, name]) => (
              <SelectItem value={key} key={key}>
                档案{name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {profileFields.map(fieldChoice)}
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className="shrink-0">装机 (MW)</span>
          <Input
            aria-label="装机容量下限 (MW)"
            aria-describedby={error ? "capacity-error" : undefined}
            className="w-20 tabular-nums"
            inputMode="decimal"
            placeholder="最低"
            value={filters.min}
            aria-invalid={Boolean(error)}
            onChange={(event) => change({ ...filters, min: event.target.value.trim() })}
          />
          <span className="text-muted-foreground">至</span>
          <Input
            aria-label="装机容量上限 (MW)"
            aria-describedby={error ? "capacity-error" : undefined}
            className="w-20 tabular-nums"
            inputMode="decimal"
            placeholder="最高"
            value={filters.max}
            aria-invalid={Boolean(error)}
            onChange={(event) => change({ ...filters, max: event.target.value.trim() })}
          />
        </div>
        <Button variant="ghost" onClick={() => change(defaultFilters)}>
          <RotateCcw />
          重置
        </Button>
      </div>
      {error && (
        <p id="capacity-error" role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
