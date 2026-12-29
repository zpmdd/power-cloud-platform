import { type ReactNode, useId } from "react";

import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { stationOptions } from "@/lib/station-options";

import type { useStation } from "../_components/scope";
import { accidentOptions, dueLabels, eventStatuses, eventTypes, toolStatuses } from "./records";
import { loanStates } from "./tool-loan";

function Field({ id, label, children }: { id: string; label?: string; children: ReactNode }) {
  if (!label) return children;
  return (
    <div data-field="">
      <label htmlFor={id} className="shrink-0 font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}

function Filter({
  labeled = false,
  label,
  value,
  options,
  userNamed = false,
  change,
}: {
  labeled?: boolean;
  label: string;
  value: string;
  options: Record<string, string>;
  userNamed?: boolean;
  change: (value: string) => void;
}) {
  const id = useId();
  const all = `全部${label}`;
  const display = (name: string) => (userNamed ? `「${name}」` : name);
  const selected = value ? display(Object.hasOwn(options, value) ? options[value] : value) : all;
  return (
    <Field id={id} label={labeled ? label : undefined}>
      <Select value={`v${value}`} onValueChange={(next) => change(next.slice(1))}>
        <SelectTrigger
          id={labeled ? id : undefined}
          className="max-w-48 *:data-[slot=select-value]:min-w-0"
          aria-label={label}
          title={selected}
        >
          <SelectValue>
            <span className="truncate whitespace-pre">{selected}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
          <SelectItem value="v" title={all}>
            {all}
          </SelectItem>
          {Object.entries(options).map(([key, name]) => {
            const text = display(name);
            return (
              <SelectItem
                key={key}
                value={`v${key}`}
                textValue={name}
                title={text}
                className="wrap-anywhere whitespace-pre-wrap"
              >
                {text}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </Field>
  );
}

type Values = Record<
  "project" | "category" | "accidentType" | "status" | "loanStatus" | "q" | "foundFrom" | "foundTo",
  string
> & { allMonths: boolean };

export function RecordFilters({
  scope: { station, stations, changeNotice, update },
  events,
  incident,
  projects,
  supportsLoans,
  current,
  filter,
  byDiscovery,
  clearDiscovery,
  search,
  invalidRange,
  filtering,
  reset,
}: {
  scope: Pick<ReturnType<typeof useStation>, "station" | "stations" | "changeNotice" | "update">;
  events: boolean;
  incident: boolean;
  projects: Record<string, string>;
  supportsLoans?: boolean;
  current: Values;
  filter: (patch: Partial<Values>) => void;
  byDiscovery: boolean;
  clearDiscovery: () => void;
  search: () => void;
  invalidRange: boolean;
  filtering: boolean;
  reset: () => void;
}) {
  const { sites, label, selectable } = stationOptions(stations);
  const formId = useId();
  const siteId = useId();
  const keywordId = useId();
  const accident = events && (
    <Filter
      labeled
      label="事故类别（自述）"
      options={accidentOptions}
      value={current.accidentType}
      change={(accidentType) => filter({ accidentType })}
    />
  );
  const primary = (
    <>
      <Filter
        labeled
        label="项目部"
        userNamed
        options={projects}
        value={current.project}
        change={(project) => filter({ project })}
      />
      {events && (
        <Field id={siteId} label="电站名称">
          <Select
            value={station.id}
            disabled={Boolean(changeNotice)}
            onValueChange={(id) => {
              if (!changeNotice && selectable(id)) update({ stationId: id });
            }}
          >
            <SelectTrigger id={siteId} aria-label="电站名称" title={label(station)} className="max-w-48">
              <SelectValue>
                <span className="truncate">{label(station)}</span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent position="popper">
              {sites.map((site) => (
                <SelectItem key={site.id} value={site.id} disabled={!selectable(site.id)}>
                  {label(site)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      <Filter
        labeled
        label={events ? "类型" : "到期情况"}
        value={current.category}
        options={events ? eventTypes : dueLabels}
        change={(category) => filter({ category })}
      />
      {!incident && accident}
      <Filter
        labeled
        label="状态"
        value={current.status}
        options={events ? eventStatuses : toolStatuses}
        change={(status) => filter({ status })}
      />
    </>
  );
  // 发现日期保持独立即时筛选，末尾搜索仍提交原表单。
  const actions = (
    <div data-actions="" className={events ? "ml-auto" : undefined}>
      <Button form={formId} type="submit" size="sm" disabled={invalidRange}>
        搜索
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={reset} disabled={!filtering}>
        重置
      </Button>
    </div>
  );
  return (
    <>
      <form
        id={formId}
        data-filters=""
        className="px-4 py-3.5 @xl:px-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!invalidRange) search();
        }}
      >
        {primary}
        {!events && (supportsLoans === true || current.loanStatus !== "") && (
          <Filter
            labeled
            label="领用状态"
            options={loanStates}
            value={current.loanStatus}
            change={(loanStatus) => filter({ loanStatus })}
          />
        )}
        <div
          data-field=""
          className={events || supportsLoans || current.loanStatus ? "@min-[980px]:col-span-2" : undefined}
        >
          <label htmlFor={keywordId} className="font-medium">
            关键字
          </label>
          <div className="relative">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <Input
              id={keywordId}
              type="search"
              className="pl-8"
              maxLength={100}
              value={current.q}
              aria-label="关键词"
              placeholder={events ? "事件描述或项目部" : "名称、编号或存放位置"}
              onChange={(event) => filter({ q: event.target.value })}
            />
          </div>
        </div>
        {incident && <div className="@min-[980px]:col-span-2">{accident}</div>}
        {!events && actions}
      </form>
      {events && (
        <div data-filters="" className="px-4 pb-3.5 @min-[740px]:@max-[980px]:grid-cols-2! @xl:px-5">
          <label htmlFor="found-from" data-field="">
            发现起始日期
            <Input
              id="found-from"
              type="date"
              aria-label="发现起始日期"
              aria-invalid={invalidRange}
              min="1000-01-01"
              max={current.foundTo || "9999-12-31"}
              value={current.foundFrom}
              onChange={(e) => filter({ foundFrom: e.target.value })}
            />
          </label>
          <label htmlFor="found-to" data-field="">
            发现结束日期
            <Input
              id="found-to"
              type="date"
              aria-label="发现结束日期"
              aria-invalid={invalidRange}
              min={current.foundFrom || "1000-01-01"}
              max="9999-12-31"
              value={current.foundTo}
              onChange={(e) => filter({ foundTo: e.target.value })}
            />
          </label>
          <div className="flex min-h-[36px] flex-wrap items-center gap-2 text-sm @min-[510px]:col-span-2">
            <label className="has-disabled:text-muted-foreground flex items-center gap-2">
              <input
                type="checkbox"
                disabled={!byDiscovery}
                checked={byDiscovery && current.allMonths}
                onChange={(e) => filter({ allMonths: e.target.checked })}
              />
              不限发生月{!byDiscovery && "（须选发现日期）"}
            </label>
            {byDiscovery && (
              <Button type="button" size="sm" variant="ghost" onClick={clearDiscovery}>
                清除发现日期
              </Button>
            )}
            {actions}
          </div>
          {invalidRange && (
            <p role="alert" className="text-destructive col-span-full text-sm">
              发现起始日期不能晚于结束日期。
            </p>
          )}
          {byDiscovery && !invalidRange && (
            <p className="text-muted-foreground col-span-full text-sm">已排除发现日期未知的事件</p>
          )}
        </div>
      )}
    </>
  );
}
