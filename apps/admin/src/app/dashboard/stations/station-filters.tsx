import { RotateCcw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { defaultFilters, type Filters, fieldValue, profileFields, type SiteProfile, statusNames } from "./profile";

export function StationFilters({
  filters,
  profiles,
  change,
  error,
}: {
  filters: Filters;
  profiles: SiteProfile[];
  change: (next: Filters) => void;
  error?: string;
}) {
  return (
    <section aria-label="筛选授权站点" className="panel space-y-2 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 grow basis-56">
          <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
          <Input
            type="search"
            className="pl-8"
            aria-label="站点关键词"
            placeholder="站名、编号、项目部或业主"
            value={filters.keyword}
            onChange={(event) => change({ ...filters, keyword: event.target.value })}
          />
        </div>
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
        {profileFields.map(({ key, label }) => {
          const choices = new Set(profiles.map((profile) => fieldValue(profile, key)));
          return (
            <Select
              key={key}
              value={filters[key]}
              onValueChange={(value) => change({ ...filters, [key]: value })}
              disabled={!choices.size && filters[key] === "all"}
            >
              <SelectTrigger aria-label={`筛选${label}`} className="min-w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">全部{label}</SelectItem>
                {Array.from(choices).map((value) => (
                  <SelectItem key={value} value={value}>
                    {value === "未提供" ? `${label}未提供` : value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          );
        })}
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
