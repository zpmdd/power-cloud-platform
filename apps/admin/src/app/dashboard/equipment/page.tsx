"use client";

import { useId, useState } from "react";

import { ClipboardList, Plus, RefreshCw, Wrench } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { useSafetyTabs } from "../_components/workspace/safety-tabs";
import { FilterToggle } from "../organization/list-tools";
import { EventExport } from "./event-export";
import { RecordImports } from "./imports";
import { RecordDialog } from "./record-dialog";
import { RecordFilters } from "./record-filters";
import { EditRecord, EventRetention, Records, type ToolView } from "./record-table";
import {
  accidentTypes,
  type Detail,
  eventStatuses,
  type Incident,
  type Kind,
  type Results,
  type Tool,
} from "./records";
import { demoRule, validLoan } from "./tool-loan";
import { LoanRecords } from "./tool-loans";

const blankDiscovery = { foundFrom: "", foundTo: "", allMonths: false };
const blank = { project: "", category: "", accidentType: "", status: "", loanStatus: "", q: "", ...blankDiscovery };
type Filters = typeof blank;

export default function EquipmentPage() {
  const scope = useStation();
  const { station, role, month, update } = scope;
  const entry = useBusinessView();
  const [kind, setKind] = useState<Kind>(entry === "tools" ? "tools" : "events");
  const tabs = useSafetyTabs("equipment", kind, (value) => setKind(value === "events" ? "events" : "tools"));
  const [filters, setFilters] = useState({ events: blank, tools: blank });
  const filterId = useId();
  const [expanded, setExpanded] = useState({ events: true, tools: true });
  const [dialog, setDialog] = useState<
    | (Partial<ToolView> & { startEditing?: boolean; retention?: Incident; retirement?: Tool; revision: number })
    | undefined
  >(undefined);
  const events = kind === "events";
  const incident = events && entry === "incidents";
  const [selectedEvent, setSelectedEvent] = useState<Incident>();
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
  const selected = selectedEvent && data?.items.includes(selectedEvent) ? selectedEvent : undefined;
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

  function refreshDetail(id?: string, retention?: Incident) {
    setDialog({
      id,
      retention,
      revision: (dialog?.revision ?? 0) + 1,
      onCloseAutoFocus: dialog?.inspection && dialog.id === id ? dialog.onCloseAutoFocus : undefined,
    });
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
      toast.success(dialog?.inspection ? "检验记录已保存" : "台账已保存", {
        description: `${record.code} · ${record.nextCheckDate ? `下次校验 ${record.nextCheckDate}` : "未登记校验日期"}`,
      });
    }
    refreshDetail(record.id);
  }

  if (tabs.pending) return tabs.pending;
  const openRecord = (id: string, startEditing?: boolean) => setDialog({ id, startEditing, revision: 0 });
  const openRetention = (event: Incident) => setDialog({ id: event.id, retention: event, revision: 0 });
  const imports = (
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
  );
  const add = role === "operator" && (
    <Button onClick={() => setDialog({ revision: 0 })}>
      <Plus />
      {events ? "新增事件" : "新增工器具"}
    </Button>
  );
  const summary = (
    <>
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
    </>
  );
  return (
    <div {...tabs.interactions} className="space-y-5">
      {tabs.destination}
      <PageHeading
        title="事件与工器具"
        reload={incident ? undefined : list.reload}
        detail={
          <>
            {station.name} · {events ? eventScope : "全站台账"}
            {readOnly && " · 只读"}
          </>
        }
      >
        {events && <MonthSelect />}
        {!incident && imports}
        {!incident && add}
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
              <RecordFilters
                scope={scope}
                events={events}
                incident={incident}
                projects={projects}
                supportsLoans={data?.supportsLoans}
                current={current}
                filter={filter}
                invalidRange={invalidRange}
                filtering={filtering}
                reset={() => filter(blank)}
              />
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
            {incident && (
              <>
                {add}
                {role === "operator" && (
                  <>
                    <EditRecord id={selected?.id} open={openRecord} />
                    <EventRetention event={selected} open={openRetention} />
                  </>
                )}
                {/* 共用导入组件先输出历史入口，事件工具栏将它排在导入之后。 */}
                <div className="flex flex-wrap gap-2 [reading-flow:flex-visual] [&>button:first-child]:order-last">
                  {imports}
                </div>
              </>
            )}
            {!incident && summary}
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
              {incident && (
                <Button
                  size="icon-sm"
                  variant="outline"
                  className="rounded-full"
                  aria-label="刷新数据"
                  title="刷新数据"
                  onClick={list.reload}
                >
                  <RefreshCw />
                </Button>
              )}
            </div>
          </div>
          {incident && <div className="flex flex-wrap items-center gap-2 px-4 pb-3 @xl:px-5">{summary}</div>}
          {events && (
            <p className="text-muted-foreground px-4 pb-3 text-xs leading-relaxed @xl:px-5">
              事件按原号留存，便于追溯更正依据和办理记录。
              {role === "operator" && "流转前，单选一条进入「事件留存」，核对原说明后可选「更正资料」。"}
              已流转事件可从行末查看历史。
            </p>
          )}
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
            open={openRecord}
            onToolView={(view) => setDialog({ ...view, revision: 0 })}
            onRetire={(tool) => setDialog({ id: tool.id, startEditing: true, retirement: tool, revision: 0 })}
            onSelection={incident ? setSelectedEvent : undefined}
            onRetention={openRetention}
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
          retention={dialog.retention}
          inspection={dialog.inspection}
          retirement={dialog.retirement}
          onCloseAutoFocus={dialog.onCloseAutoFocus}
          project={current.project || (data?.projects.length === 1 ? data.projects[0] : "")}
          close={() => setDialog(undefined)}
          saved={saved}
          refresh={() => refreshDetail(dialog.id, dialog.retention)}
        />
      )}
    </div>
  );
}
