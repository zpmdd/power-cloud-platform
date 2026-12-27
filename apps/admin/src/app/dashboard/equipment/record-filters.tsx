import { type ReactNode, useId } from "react";

import { RotateCcw, Search } from "lucide-react";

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
    <div className="flex min-w-0 items-center gap-2 text-sm [&>button]:min-w-0 [&>button]:flex-1">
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

type Values = Record<"project" | "category" | "accidentType" | "status" | "loanStatus" | "q", string>;

export function RecordFilters({
  scope: { station, stations, changeNotice, update },
  events,
  incident,
  projects,
  supportsLoans,
  current,
  filter,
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
  invalidRange: boolean;
  filtering: boolean;
  reset: () => void;
}) {
  const { sites, label, selectable } = stationOptions(stations);
  const siteId = useId();
  const keywordId = useId();
  const accident = events && (
    <Filter
      label="事故类别（自述）"
      options={accidentOptions}
      value={current.accidentType}
      change={(accidentType) => filter({ accidentType })}
    />
  );
  const primary = (
    <>
      <Filter
        labeled={incident}
        label="项目部"
        userNamed
        options={projects}
        value={current.project}
        change={(project) => filter({ project })}
      />
      {events && (
        <Field id={siteId} label={incident ? "电站名称" : undefined}>
          <Select
            value={station.id}
            disabled={Boolean(changeNotice)}
            onValueChange={(id) => {
              if (!changeNotice && selectable(id)) update({ stationId: id });
            }}
          >
            <SelectTrigger
              id={incident ? siteId : undefined}
              aria-label="电站名称"
              title={label(station)}
              className="max-w-48"
            >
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
        labeled={incident}
        label={events ? "类型" : "到期情况"}
        value={current.category}
        options={events ? eventTypes : dueLabels}
        change={(category) => filter({ category })}
      />
      {!incident && accident}
      <Filter
        labeled={incident}
        label="状态"
        value={current.status}
        options={events ? eventStatuses : toolStatuses}
        change={(status) => filter({ status })}
      />
    </>
  );
  return (
    <>
      {incident ? (
        <div className="grid w-full gap-x-4 gap-y-2 @xl:grid-cols-2 @4xl:grid-cols-4">{primary}</div>
      ) : (
        primary
      )}
      {!events && (supportsLoans === true || current.loanStatus !== "") && (
        <Filter
          label="领用状态"
          options={loanStates}
          value={current.loanStatus}
          change={(loanStatus) => filter({ loanStatus })}
        />
      )}
      {incident && (
        <label htmlFor={keywordId} className="text-sm font-medium">
          关键字
        </label>
      )}
      <div className="relative min-w-36 flex-1 @3xl:max-w-72">
        <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
        <Input
          id={incident ? keywordId : undefined}
          type="search"
          className="pl-8"
          maxLength={100}
          value={current.q}
          aria-label="关键词"
          placeholder={events ? "搜索事件描述或项目部" : "搜索名称、编号或存放位置"}
          onChange={(event) => filter({ q: event.target.value })}
        />
      </div>
      <Button type="submit" size="sm" disabled={invalidRange}>
        <Search /> 搜索
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={reset} disabled={!filtering}>
        <RotateCcw />
        重置
      </Button>
      {incident && <div className="ml-auto">{accident}</div>}
    </>
  );
}
