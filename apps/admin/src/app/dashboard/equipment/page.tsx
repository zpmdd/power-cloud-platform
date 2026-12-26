"use client";

import { useState } from "react";

import { ClipboardList, Plus, RotateCcw, Search, Wrench } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { useSafetyTabs } from "../_components/workspace/safety-tabs";
import { EventExport } from "./event-export";
import { RecordImports } from "./imports";
import { RecordDialog } from "./record-dialog";
import {
  type Detail,
  dueLabels,
  eventStatuses,
  eventTypes,
  type Incident,
  type Kind,
  type Results,
  type Tool,
  toolStatuses,
} from "./records";
import { CheckDue, EventStatus } from "./status";
import { demoRule, loanStates, validLoan } from "./tool-loan";
import { LoanCell, LoanRecords } from "./tool-loans";

const blankDiscovery = { foundFrom: "", foundTo: "", allMonths: false };
const blank = { project: "", category: "", status: "", loanStatus: "", q: "", ...blankDiscovery };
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

function EventCells({ item }: { item: Incident }) {
  return (
    <>
      <td>
        <p className="max-w-60 truncate font-medium @4xl:max-w-xs" title={item.description}>
          {item.description}
        </p>
        <p className="text-muted-foreground mt-1 max-w-60 truncate text-xs">
          {eventTypes[item.type]} · {item.project}
        </p>
      </td>
      <td className="hidden tabular-nums @xl:table-cell">
        发生 {timestamp(item.occurredAt).slice(0, 16)}
        <p className="text-muted-foreground mt-1 text-xs">
          发现 {item.foundAt ? timestamp(item.foundAt).slice(0, 16) : "未知"}
        </p>
      </td>
      <td className="hidden @3xl:table-cell">{item.completedAt ? timestamp(item.completedAt).slice(0, 16) : "—"}</td>
      <td>
        <EventStatus status={item.status} />
      </td>
    </>
  );
}

function ToolCells({ item }: { item: Tool }) {
  return (
    <>
      <td>
        <p className="max-w-44 truncate font-medium" title={item.name}>
          {item.name}
        </p>
        <p className="text-muted-foreground mt-1 max-w-44 truncate text-xs">
          {item.code} · {toolStatuses[item.status]}
        </p>
      </td>
      <td className="hidden @3xl:table-cell">
        <p className="max-w-44 truncate">{item.project}</p>
        <p className="text-muted-foreground mt-1 max-w-44 truncate text-xs">{item.location || "—"}</p>
      </td>
      <td className="hidden max-w-36 truncate @5xl:table-cell">{item.model || "—"}</td>
      <td className="hidden @xl:table-cell">
        {item.lastCheckDate ?? "—"}
        <p className="text-muted-foreground mt-1 text-xs">周期 {item.cycleMonths} 个月</p>
      </td>
      <td>
        <p className="mb-1 font-medium">{item.nextCheckDate ?? "—"}</p>
        <CheckDue tool={item} />
      </td>
    </>
  );
}

function Records({
  kind,
  data,
  open,
  reload,
}: {
  kind: Kind;
  data: Results;
  open: (id: string) => void;
  reload: () => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table" aria-label={kind === "events" ? "不安全事件" : "安全工器具台账"}>
        <thead>
          <tr>
            {kind === "events" ? (
              <>
                <th>事件描述 / 类型与项目部</th>
                <th className="hidden @xl:table-cell">发生时间 / 发现时间</th>
                <th className="hidden @3xl:table-cell">完成时间</th>
                <th>处理状态</th>
              </>
            ) : (
              <>
                <th>名称 / 编号与状态</th>
                <th className="hidden @3xl:table-cell">项目部 / 存放位置</th>
                <th className="hidden @5xl:table-cell">规格型号</th>
                <th className="hidden @xl:table-cell">上次校验 / 检验周期</th>
                <th>下次校验</th>
                {data.supportsLoans && <th>领用演练</th>}
              </>
            )}
            <th className="text-right">操作</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((item) => (
            <tr key={item.id}>
              {"description" in item ? <EventCells item={item} /> : <ToolCells item={item} />}
              {data.supportsLoans && "code" in item && <LoanCell tool={item} reload={reload} />}
              <td className="text-right">
                <Button
                  variant="ghost"
                  className="text-(--series-primary)"
                  size="sm"
                  aria-label={
                    "description" in item
                      ? `${item.actions.length ? "处理跟踪" : "详情"} ${item.description}`
                      : `详情 ${item.code}`
                  }
                  onClick={() => open(item.id)}
                >
                  {"actions" in item && item.actions.length ? "处理跟踪" : "详情"}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function EquipmentPage() {
  const { station, role, month, update } = useStation();
  const entry = useBusinessView();
  const [kind, setKind] = useState<Kind>(entry === "tools" ? "tools" : "events");
  const tabs = useSafetyTabs("equipment", kind, (value) => setKind(value === "events" ? "events" : "tools"));
  const [filters, setFilters] = useState({ events: blank, tools: blank });
  const [dialog, setDialog] = useState<{ id?: string; revision: number } | undefined>(undefined);
  const events = kind === "events";
  const current = filters[kind];
  const params = new URLSearchParams();
  const byDiscovery = events && Boolean(current.foundFrom || current.foundTo);
  const allMonths = byDiscovery && current.allMonths;
  const eventScope = allMonths ? "按发现日期查询，不限发生月" : "按发生月查询";
  const emptyEvents = allMonths ? "所选发现日期内没有符合条件的事件" : "所选发生月内没有符合条件的事件";
  const invalidRange =
    events && current.foundFrom !== "" && current.foundTo !== "" && current.foundFrom > current.foundTo;
  if (events) {
    if (!allMonths) params.set("month", month);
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
        if (!byDiscovery) return false;
        const day = item.foundAt?.slice(0, 10);
        return !day || day < current.foundFrom || (!!current.foundTo && day > current.foundTo);
      }));
  const data = mismatch ? undefined : list.data;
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
    if (!dialog?.id || corrected) {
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
            {events ? "登记事件" : "新增工器具"}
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
          <div className="flex flex-wrap items-center gap-2 px-4 py-3.5 @xl:px-5">
            <Filter
              label="项目部"
              userNamed
              options={projects}
              value={current.project}
              change={(project) => filter({ project })}
            />
            <Filter
              label={events ? "类型" : "到期情况"}
              value={current.category}
              options={events ? eventTypes : dueLabels}
              change={(category) => filter({ category })}
            />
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
            <Button
              variant="ghost"
              size="sm"
              onClick={() => filter(blank)}
              disabled={!Object.values(current).some(Boolean)}
            >
              <RotateCcw />
              重置
            </Button>
          </div>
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
          {!invalidRange && !data && (
            <Pending reload={list.reload} error={mismatch ? "记录与当前站点或日期不符，请重新读取。" : list.error} />
          )}
          {data && (
            <>
              {!events && (
                <p className="text-muted-foreground px-4 pb-3 text-xs leading-relaxed @xl:px-5">
                  {data.supportsLoans ? demoRule : "当前服务未提供领还演练，仍可查看原台账。"}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 @xl:px-5">
                <h2 className="panel-title">
                  {events ? "事件记录" : "工器具台账"}{" "}
                  <span className="text-muted-foreground ml-2 text-xs font-normal" aria-live="polite">
                    共 {data.items.length} 条
                  </span>
                </h2>
                <span className="text-muted-foreground text-xs">
                  {events
                    ? "时间均为东八区，周月报按发生日统计"
                    : `截至 ${data.asOf} · 演示中未来 ${data.warningDays} 天到期的记录标为临期`}
                </span>
                {events && <EventExport rows={data.items} />}
                {!events && data.supportsLoans && <LoanRecords />}
              </div>
              {data.items.length ? (
                <Records kind={kind} data={data} open={(id) => setDialog({ id, revision: 0 })} reload={list.reload} />
              ) : (
                <Empty>
                  {events ? emptyEvents : "没有符合条件的工器具"}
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
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
      {dialog && (
        <RecordDialog
          key={dialog.revision}
          kind={kind}
          id={dialog.id}
          project={current.project || (data?.projects.length === 1 ? data.projects[0] : "")}
          close={() => setDialog(undefined)}
          saved={saved}
          refresh={() => refreshDetail(dialog.id)}
        />
      )}
    </div>
  );
}
