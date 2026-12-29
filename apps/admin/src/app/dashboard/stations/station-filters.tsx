import { type MouseEvent, useId, useRef } from "react";

import { ChevronDown } from "lucide-react";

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
  id,
  label,
  all = label,
  value,
  options,
  change,
  loading,
}: {
  id: string;
  label: string;
  all?: string;
  value: string;
  options: Map<string, string>;
  change: (value: string) => void;
  loading?: boolean;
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
        id={id}
        aria-label={`筛选${label}`}
        aria-invalid={invalid}
        aria-busy={waiting}
        title={options.get(value)}
        className="w-full min-w-0"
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
  const extraFields = useRef<HTMLDivElement>(null);
  function toggle(event: MouseEvent<HTMLButtonElement>) {
    const trigger = event.currentTarget;
    toggleMore?.();
    // 窄屏的操作组在末尾，键盘展开后直接进入新出现的第一项，避免 Tab 跳过新条件。
    if (event.detail === 0) {
      requestAnimationFrame(() => {
        if (document.activeElement !== trigger) return;
        const first = !more && extraFields.current?.querySelector<HTMLButtonElement>("button:enabled");
        if (first) first.focus();
        else trigger.scrollIntoView({ block: "nearest" });
      });
    }
  }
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
        id={`${extraId}-${key}`}
        label={label}
        all={table ? label.slice(2) : label}
        value={filters[key] === "all" ? "" : filters[key]}
        options={choices}
        loading={loading}
        change={(value) => change({ ...filters, [key]: value || "all" })}
      />
    );
  }
  const count = tableFields.filter(({ key }) => filters[key] !== "all").length;
  const reset = (
    <Button type="button" variant="outline" onClick={() => change(defaultFilters)}>
      重置
    </Button>
  );
  return (
    <>
      <div data-filter-grid="">
        <div data-field="">
          <label htmlFor={`${extraId}-owner`}>业主</label>
          <ExactChoice
            id={`${extraId}-owner`}
            label="业主"
            value={filters.owner}
            options={owners}
            loading={loading}
            change={chooseOwner}
          />
        </div>
        <div data-field="">
          <label htmlFor={`${extraId}-site`}>电站名称</label>
          <ExactChoice
            id={`${extraId}-site`}
            label={table ? "电站名称" : "电站"}
            all="电站"
            value={filters.stationId}
            options={sites}
            loading={loading}
            change={(stationId) => change({ ...filters, stationId })}
          />
        </div>
        <div data-field="">
          <label htmlFor={`${extraId}-keyword`}>关键字</label>
          <Input
            id={`${extraId}-keyword`}
            type="search"
            aria-label={table ? "关键字" : "站点关键词"}
            placeholder={table ? "调度 地址 电压 容量" : "站名 编号 项目部 业主"}
            title={
              table ? "按调度名称、地址、电压等级、核定或实际容量（MW）查找" : "按站名、编号、项目部、业主或别名查找"
            }
            value={filters.keyword}
            onChange={(event) => change({ ...filters, keyword: event.target.value })}
          />
        </div>
        {!table && (
          <div data-field="">
            <label htmlFor={`${extraId}-status`}>档案状态</label>
            <Select value={filters.status} onValueChange={(status) => change({ ...filters, status })}>
              <SelectTrigger id={`${extraId}-status`} aria-label="筛选档案状态" className="w-full min-w-0">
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
          </div>
        )}
        <div data-fields="extra" id={extraId} ref={extraFields} hidden={table && !more}>
          {(table ? tableFields : profileFields).map((field) => (
            <div key={field.key} data-field="">
              <label htmlFor={`${extraId}-${field.key}`}>{field.label}</label>
              {fieldChoice(field)}
            </div>
          ))}
        </div>
        {table ? (
          <div data-actions="">
            <Button type="submit" title="按当前条件查看结果">
              搜索
            </Button>
            {reset}
            <Button type="button" variant="ghost" aria-expanded={more} aria-controls={extraId} onClick={toggle}>
              {more ? "收起更多" : "更多条件"}
              {count > 0 && <span>({count})</span>}
              <ChevronDown className={more ? "rotate-180" : undefined} />
            </Button>
          </div>
        ) : (
          <>
            <div data-field="">
              <label htmlFor={`${extraId}-min`}>装机 MW</label>
              <div className="flex min-w-0 items-center gap-1">
                <Input
                  id={`${extraId}-min`}
                  aria-label="装机容量下限 (MW)"
                  aria-describedby={error ? "capacity-error" : undefined}
                  className="tabular-nums"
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
                  className="tabular-nums"
                  inputMode="decimal"
                  placeholder="最高"
                  value={filters.max}
                  aria-invalid={Boolean(error)}
                  onChange={(event) => change({ ...filters, max: event.target.value.trim() })}
                />
              </div>
            </div>
            <div className="col-end-[-1] justify-self-end">{reset}</div>
          </>
        )}
      </div>
      {error && (
        <p id="capacity-error" role="alert" className="text-destructive mt-3 text-sm">
          {error}
        </p>
      )}
    </>
  );
}
