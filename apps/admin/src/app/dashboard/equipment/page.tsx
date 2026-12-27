"use client";

import { useId, useState } from "react";

import { ClipboardList, Plus, RotateCcw, Search, Wrench } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { stationOptions } from "@/lib/station-options";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { useSafetyTabs } from "../_components/workspace/safety-tabs";
import { FilterToggle } from "../organization/list-tools";
import { EventExport } from "./event-export";
import { RecordImports } from "./imports";
import { RecordDialog } from "./record-dialog";
import { Records } from "./record-table";
import {
  accidentOptions,
  accidentTypes,
  type Detail,
  dueLabels,
  eventStatuses,
  eventTypes,
  type Kind,
  type Results,
  toolStatuses,
} from "./records";
import { demoRule, loanStates, validLoan } from "./tool-loan";
import { LoanRecords } from "./tool-loans";

const blankDiscovery = { foundFrom: "", foundTo: "", allMonths: false };
const blank = { project: "", category: "", accidentType: "", status: "", loanStatus: "", q: "", ...blankDiscovery };
type Filters = typeof blank;

function Filter({
  label,
  value,
  options,
  userNamed = false,
  change,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  userNamed?: boolean;
  change: (value: string) => void;
}) {
  const all = `全部${label}`;
  const display = (name: string) => (userNamed ? `「${name}」` : name);
  const selected = value ? display(Object.hasOwn(options, value) ? options[value] : value) : all;
  return (
    <Select value={`v${value}`} onValueChange={(next) => change(next.slice(1))}>
      <SelectTrigger className="max-w-48 *:data-[slot=select-value]:min-w-0" aria-label={label} title={selected}>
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
  );
}

export default function EquipmentPage() {
  const { station, stations, role, month, update, changeNotice } = useStation();
  const { sites, label, selectable } = stationOptions(stations);
  const entry = useBusinessView();
  const [kind, setKind] = useState<Kind>(entry === "tools" ? "tools" : "events");
  const tabs = useSafetyTabs("equipment", kind, (value) => setKind(value === "events" ? "events" : "tools"));
  const [filters, setFilters] = useState({ events: blank, tools: blank });
  const filterId = useId();
  const [expanded, setExpanded] = useState({ events: true, tools: true });
  const [dialog, setDialog] = useState<{ id?: string; startEditing?: boolean; revision: number } | undefined>(
    undefined,
  );
  const events = kind === "events";
  const current = filters[kind];
  const filtering = Object.values(current).some(Boolean);
  const params = new URLSearchParams();
  const byDiscovery = events && Boolean(current.foundFrom || current.foundTo);
  const allMonths = byDiscovery && current.allMonths;
  const eventScope = allMonths ? "按发现日期查询，不限发生月" : "按发生月查询";
  const emptyEvents = allMonths ? "所选发现日期内没有符合条件的事件" : "所选发生月内没有符合条件的事件";
  const invalidRange =
    events && current.foundFrom !== "" && current.foundTo !== "" && current.foundFrom > current.foundTo;
  if (events) {
    if (!allMonths) params.set("month", month);
    if (current.accidentType) params.set("accidentType", current.accidentType);
    if (current.foundFrom) params.set("foundFrom", current.foundFrom);
    if (current.foundTo) params.set("foundTo", current.foundTo);
  }
  if (current.project) params.set("project", current.project);
  if (current.status) params.set("status", current.status);
  if (!events && current.loanStatus) params.set("loanStatus", current.loanStatus);
  if (current.category) params.set(events ? "type" : "dueStatus", current.category);
  if (current.q.trim()) params.set("q", current.q.trim());
  const list = useResource<Results>(
    role,
    invalidRange ? null : stationPath(station.id, `equipment/${kind}${params.size ? `?${params}` : ""}`),
  );
  const mismatch =
    list.data &&
    (list.data.stationId !== station.id ||
      list.data.items.some((item) => {
        if (item.stationId !== station.id) return true;
        if (!events) {
          return (
            !("code" in item) ||
            (list.data?.supportsLoans === true && !validLoan(item, list.data.asOf)) ||
            (current.loanStatus !== "" && item.loan?.state !== current.loanStatus)
          );
        }
        if (!("description" in item) || (!allMonths && item.occurredAt.slice(0, 7) !== month)) return true;
        if (current.accidentType && (item.accidentType ?? "unrecorded") !== current.accidentType) return true;
        if (!byDiscovery) return false;
        const day = item.foundAt?.slice(0, 10);
        return !day || day < current.foundFrom || (!!current.foundTo && day > current.foundTo);
      }));
  const data = mismatch ? undefined : list.data;
  const filterStatus = data ? "已筛选" : "有筛选条件";
  const counts = data?.accidentCounts;
  const declarations =
    counts &&
    Object.entries(accidentTypes).flatMap(([key, name]) => {
      const count = counts[key as keyof typeof accidentTypes];
      return count ? [`${name} ${count} 次`] : [];
    });
  const projects = Object.fromEntries((data?.projects ?? []).map((name) => [name, name]));
  const readOnly = role === "manager" || (!events && role === "reviewer");

  function filter(patch: Partial<Filters>) {
    setFilters((prev) => {
      const next = { ...prev[kind], ...patch };
      if (!next.foundFrom && !next.foundTo) next.allMonths = false;
      return { ...prev, [kind]: next };
    });
  }

  function refreshDetail(id?: string) {
    setDialog({ id, revision: (dialog?.revision ?? 0) + 1 });
    list.reload();
  }

  function saved(record: Detail) {
    const corrected = "description" in record && record.history.at(-1)?.action === "correct";
    if (record.version === 1 || corrected) {
      filter(blank);
      if ("occurredAt" in record) update({ month: record.occurredAt.slice(0, 7) });
    }
    if ("description" in record) {
      toast.success(corrected ? "事件资料已更正" : "事件已更新", {
        description: corrected
          ? `V${record.version} · 已按发生月 ${record.occurredAt.slice(0, 7)} 重新查询`
          : eventStatuses[record.status],
      });
    } else {
      toast.success("台账已保存", {
        description: `${record.code} · ${record.nextCheckDate ? `下次校验 ${record.nextCheckDate}` : "未登记校验日期"}`,
      });
    }
    refreshDetail(record.id);
  }

  if (tabs.pending) return tabs.pending;
  return (
    <div {...tabs.interactions} className="space-y-5">
      {tabs.destination}
      <PageHeading
        title="事件与工器具"
        reload={list.reload}
        detail={
          <>
            {station.name} · {events ? eventScope : "全站台账"}
            {readOnly && " · 只读"}
          </>
        }
      >
        {events && <MonthSelect />}
        <RecordImports
          key={kind}
          kind={kind}
          imported={(firstMonth) => {
            filter(blank);
            if (firstMonth) update({ month: firstMonth });
            list.reload();
          }}
          openRecord={(id) => setDialog({ id, revision: 0 })}
        />
        {role === "operator" && (
          <Button onClick={() => setDialog({ revision: 0 })}>
            <Plus />
            {events ? "新增事件" : "新增工器具"}
          </Button>
        )}
      </PageHeading>
      <Tabs value={kind} onValueChange={tabs.onValueChange} className="gap-4">
        <TabsList aria-label="记录类别">
          <TabsTrigger value="events">
            <ClipboardList />
            不安全事件
          </TabsTrigger>
          <TabsTrigger value="tools">
            <Wrench />
            安全工器具
          </TabsTrigger>
        </TabsList>
        <TabsContent key={kind} value={kind} className="panel overflow-hidden">
          <div id={filterId} hidden={!expanded[kind]}>
            <form
              className="flex flex-wrap items-center gap-2 px-4 py-3.5 @xl:px-5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!invalidRange) list.reload();
              }}
            >
              <Filter
                label="项目部"
                userNamed
                options={projects}
                value={current.project}
                change={(project) => filter({ project })}
              />
              {events && (
                <Select
                  value={station.id}
                  disabled={Boolean(changeNotice)}
                  onValueChange={(id) => {
                    if (!changeNotice && selectable(id)) update({ stationId: id });
                  }}
                >
                  <SelectTrigger aria-label="电站名称" title={label(station)} className="max-w-48">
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
              )}
              <Filter
                label={events ? "类型" : "到期情况"}
                value={current.category}
                options={events ? eventTypes : dueLabels}
                change={(category) => filter({ category })}
              />
              {events && (
                <Filter
                  label="事故类别（自述）"
                  options={accidentOptions}
                  value={current.accidentType}
                  change={(accidentType) => filter({ accidentType })}
                />
              )}
              <Filter
                label="状态"
                value={current.status}
                options={events ? eventStatuses : toolStatuses}
                change={(status) => filter({ status })}
              />
              {!events && (data?.supportsLoans === true || current.loanStatus !== "") && (
                <Filter
                  label="领用状态"
                  options={loanStates}
                  value={current.loanStatus}
                  change={(loanStatus) => filter({ loanStatus })}
                />
              )}
              <div className="relative min-w-36 flex-1 @3xl:max-w-72">
                <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
                <Input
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
              <Button type="button" variant="ghost" size="sm" onClick={() => filter(blank)} disabled={!filtering}>
                <RotateCcw />
                重置
              </Button>
            </form>
            {events && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-3.5 text-sm @xl:px-5">
                <label htmlFor="found-from" className="flex items-center gap-2">
                  发现日期从
                  <Input
                    id="found-from"
                    type="date"
                    className="w-40"
                    aria-label="发现起始日期"
                    min="1000-01-01"
                    max={current.foundTo || "9999-12-31"}
                    value={current.foundFrom}
                    onChange={(e) => filter({ foundFrom: e.target.value })}
                  />
                </label>
                <label htmlFor="found-to" className="flex items-center gap-2">
                  至
                  <Input
                    id="found-to"
                    type="date"
                    className="w-40"
                    aria-label="发现结束日期"
                    min={current.foundFrom || "1000-01-01"}
                    max="9999-12-31"
                    value={current.foundTo}
                    onChange={(e) => filter({ foundTo: e.target.value })}
                  />
                </label>
                <label className="has-disabled:text-muted-foreground flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!byDiscovery}
                    checked={allMonths}
                    onChange={(e) => filter({ allMonths: e.target.checked })}
                  />
                  发现日期不限发生月
                </label>
                {byDiscovery && (
                  <Button size="sm" variant="ghost" onClick={() => filter(blankDiscovery)}>
                    清除发现日期
                  </Button>
                )}
                {invalidRange ? (
                  <p role="alert" className="text-destructive text-xs">
                    发现起始日期不能晚于结束日期。
                  </p>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    {!byDiscovery && "填写任一日期后，可勾选跨月查询。"}
                    {byDiscovery && (allMonths ? "切换月份不影响当前结果。" : "在所选发生月内查询。")}
                    发现日期含首尾，筛选时排除发现时间未知的事件。
                  </p>
                )}
              </div>
            )}
          </div>
          {data && !events && (
            <p className="text-muted-foreground px-4 py-3 text-xs leading-relaxed @xl:px-5">
              {data.supportsLoans ? demoRule : "当前服务未提供领还演练，仍可查看原台账。"}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 @xl:px-5">
            <h2 className="panel-title">
              {events ? "事件记录" : "工器具台账"}
              {data && (
                <span className="text-muted-foreground ml-2 text-xs font-normal" aria-live="polite">
                  共 {data.items.length} 条
                </span>
              )}
            </h2>
            {data && (
              <span className="text-muted-foreground text-xs">
                {events
                  ? "时间均为东八区，周月报按发生日统计"
                  : `截至 ${data.asOf} · 演示中未来 ${data.warningDays} 天到期的记录标为临期`}
              </span>
            )}
            {data && events && <EventExport rows={data.items} />}
            {!events && data?.supportsLoans && <LoanRecords />}
            <div className="ml-auto flex items-center gap-2">
              {!expanded[kind] && filtering && (
                <span role="status" className="text-xs text-(--series-primary)">
                  {invalidRange ? "发现日期范围有误，请展开筛选调整" : filterStatus}
                </span>
              )}
              <FilterToggle
                label={events ? "不安全事件" : "安全工器具"}
                controls={filterId}
                open={expanded[kind]}
                onOpenChange={(open) => setExpanded((prev) => ({ ...prev, [kind]: open }))}
              />
            </div>
          </div>
          {!invalidRange && !data && (
            <Pending reload={list.reload} error={mismatch ? "记录与当前站点或日期不符，请重新读取。" : list.error} />
          )}
          {events && current.project && !allMonths && declarations && (
            <p className="text-muted-foreground px-4 pb-3 text-xs wrap-anywhere @xl:px-5">
              {current.project} · {month} 发生 · 当前筛选内的虚构自述 · {declarations.join("，") || "暂无事故类别登记"}
              。未登记不代表无事故。
            </p>
          )}
          <Records
            key={params.toString()}
            kind={kind}
            data={data}
            open={(id, startEditing) => setDialog({ id, startEditing, revision: 0 })}
            reload={list.reload}
          >
            <Empty>
              暂无数据 · {events ? emptyEvents : "没有符合条件的工器具"}
              {events && !byDiscovery && month !== "2026-11" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    filter(blank);
                    update({ month: "2026-11" });
                  }}
                >
                  查看 2026 年 11 月样例
                </Button>
              )}
            </Empty>
          </Records>
        </TabsContent>
      </Tabs>
      {dialog && (
        <RecordDialog
          key={dialog.revision}
          kind={kind}
          id={dialog.id}
          startEditing={dialog.startEditing}
          project={current.project || (data?.projects.length === 1 ? data.projects[0] : "")}
          close={() => setDialog(undefined)}
          saved={saved}
          refresh={() => refreshDetail(dialog.id)}
        />
      )}
    </div>
  );
}
