import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { stationOptions } from "@/lib/station-options";

import { MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";

export const types = { work: "工作票", operation: "操作票" };
export const statuses = { archived: "已归档", voided: "已作废" };

export type Ticket = {
  id: string;
  stationId: string;
  type: keyof typeof types;
  title: string;
  archivedOn: string;
  status?: keyof typeof statuses;
  project?: string | null;
  completedAt?: string | null;
  subtype?: string | null;
  businessStatus?: string | null;
  qualified?: boolean | null;
  remark?: string | null;
};

export const initialFilters = {
  source: "all",
  mode: "month",
  type: "all",
  subtype: "",
  status: "all",
  project: "all",
  startDate: "",
  endDate: "",
  completedFrom: "",
  completedTo: "",
  keyword: "",
  number: "",
};

type Filters = typeof initialFilters;

function validDay(day: string) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith("0000")) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

// 对照实际发出的条件核验整份清单，不能只在页面上滤掉错行，导出仍会使用原查询。
export function matchesArchive(row: Ticket, stationId: string, params: URLSearchParams, legacy: boolean) {
  if (!row || row.stationId !== stationId || typeof row.id !== "string" || !row.id.trim()) return false;
  const { type, status, project, archivedOn, completedAt } = row;
  if (typeof row.title !== "string" || !validDay(archivedOn)) return false;
  if (type !== "work" && type !== "operation") return false;
  if (status !== "archived" && status !== "voided" && !(legacy && status === undefined)) return false;
  for (const value of [project, row.subtype, row.businessStatus, row.remark]) {
    if (value != null && (typeof value !== "string" || !value.trim())) return false;
  }
  if (row.qualified != null && typeof row.qualified !== "boolean") return false;
  if (params.has("subtype") && row.subtype !== params.get("subtype")) return false;
  if (params.has("type") && type !== params.get("type")) return false;
  if (params.has("status") && status !== params.get("status")) return false;
  if (params.has("project") && project !== params.get("project")) return false;
  const keyword = params.get("q") ?? "";
  const id = row.id.toLowerCase();
  if (!id.includes(keyword.toLowerCase()) && !row.title.includes(keyword)) return false;
  if (!id.includes(params.get("number")?.toLowerCase() ?? "")) return false;
  if (params.has("month") && archivedOn.slice(0, 7) !== params.get("month")) return false;
  if (archivedOn < (params.get("startDate") ?? "") || archivedOn > (params.get("endDate") ?? "9999-12-31"))
    return false;

  const from = params.get("completedFrom");
  const to = params.get("completedTo");
  if (completedAt == null) return !from && !to;
  if (
    status !== "archived" ||
    typeof completedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\+08:00$/.test(completedAt) ||
    !validDay(completedAt.slice(0, 10))
  )
    return false;
  // 依照查询精度比较东八区时间，截止日期含全天，截止分钟含最后一秒。
  return (!from || completedAt.slice(0, from.length) >= from) && (!to || completedAt.slice(0, to.length) <= to);
}

export function archiveQuery(
  filters: Filters,
  month: string,
  management = false,
): { query?: string; hint?: string; error?: string } {
  const { mode, type, status, project, startDate, endDate, completedFrom, completedTo, keyword, number } = filters;
  const params = new URLSearchParams();
  if (type !== "all") params.set("type", type);
  if (filters.subtype) params.set("subtype", filters.subtype);
  if (status !== "all") params.set("status", status);
  if (project !== "all") params.set("project", project);
  if (mode === "number") {
    if (!number.trim())
      return {
        hint: management
          ? "输入完整或部分原票号或登记号，回查本站所有月份。"
          : "输入完整或部分档案编号，回查本站所有月份。",
      };
    params.set("number", number.trim());
  } else {
    if (keyword.trim()) params.set("q", keyword.trim());
    if (mode === "month") {
      params.set("month", month);
    } else if (mode === "completed") {
      if (!completedFrom && !completedTo) {
        if (!management) return { hint: "请选择完成日期的起点或终点，可跨归档月份查询。" };
        // 仅给管理清单指定完整归档范围，避免空条件触发服务的默认月份或排除完成时间未知的档案。
        params.set("startDate", "0001-01-01");
      }
      const lastMinute = completedTo.length === 10 ? `${completedTo}T23:59` : completedTo;
      if (lastMinute && completedFrom > lastMinute) return { error: "完成时间的起点不能晚于终点。" };
      if (completedFrom) params.set("completedFrom", completedFrom);
      if (completedTo) params.set("completedTo", completedTo);
    } else {
      if (!startDate && !endDate) return { hint: "请选择开始日期或结束日期，可跨月查询。" };
      if (startDate && endDate && startDate > endDate) return { error: "开始日期不能晚于结束日期。" };
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);
    }
  }
  return { query: params.toString() };
}

export function archiveExportParams(params: URLSearchParams, legacy: boolean, includeBusiness: boolean) {
  const result = new URLSearchParams(params);
  if (!legacy) {
    result.set("includeDetails", "1");
    if (includeBusiness) result.set("includeBusiness", "1");
  }
  return result;
}

// FNV-1a 64 位短标识仅用于区分筛选，不把查询原文放进文件名或通知。
function filterCode(value: string) {
  let hash = BigInt("0xcbf29ce484222325");
  const prime = BigInt("0x100000001b3");
  for (const byte of new TextEncoder().encode(value)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * prime);
  }
  return hash.toString(36).padStart(13, "0");
}

function dateLabel(value: string | null) {
  if (!value) return "";
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(value)) return "日期未定";
  return value.replace("T", "_").replace(":", "-");
}

function periodLabel(params: URLSearchParams) {
  const month = params.get("month");
  if (month && /^\d{4}-\d{2}$/.test(month)) return `归档月${month}`;
  const number = params.get("number");
  if (number) return `跨月编号回查-${filterCode(number)}`;
  if (params.get("startDate") === "0001-01-01" && !params.has("endDate")) return "不限日期";
  const completed = params.has("completedFrom") || params.has("completedTo");
  const basis = completed ? "完成时间" : "归档日";
  const start = dateLabel(params.get(completed ? "completedFrom" : "startDate"));
  const end = dateLabel(params.get(completed ? "completedTo" : "endDate"));
  if (start && end) return `${basis}${start}至${end}`;
  if (start) return `${basis}自${start}起`;
  if (end) return `${basis}截至${end}`;
  return "待选范围";
}

// 只读取本次已生效的查询项。站号和周期限格式，变长文本用等长标识，保留完整日期和扩展名。
export function ticketCsvName(
  stationId: string,
  params: URLSearchParams,
  { legacy = false, reportPeriod }: { legacy?: boolean; reportPeriod?: string } = {},
) {
  const site = /^[A-Za-z0-9_-]{1,16}$/.test(stationId) ? stationId : `站点${filterCode(stationId)}`;
  const type = params.get("type");
  const category = type === "work" || type === "operation" ? types[type] : "全部票种";
  const subtype = params.get("subtype");
  const status = params.get("status");
  const project = params.get("project");
  const keyword = params.get("q");
  const parts = ["电力云平台", site, reportPeriod ? "两票核对" : "两票档案"];
  if (reportPeriod && /^\d{4}-W?\d{2}$/.test(reportPeriod)) parts.push(reportPeriod);
  parts.push(
    reportPeriod ? `按${periodLabel(params)}` : periodLabel(params),
    subtype ? `细分票种${filterCode(subtype)}` : category,
    status === "archived" || status === "voided" ? statuses[status] : "全部状态",
    project ? `项目部${filterCode(project)}` : "全站",
  );
  if (keyword) parts.push(`关键词${filterCode(keyword)}`);
  if (params.get("includeBusiness") === "1") parts.push("含业务栏");
  if (legacy) parts.push("旧版8列");
  return `${parts.join("-")}-虚构.csv`;
}

function CompletionBound({
  label,
  value,
  change,
}: {
  label: "起" | "止";
  value: string;
  change: (value: string) => void;
}) {
  const [day, minute = ""] = value.split("T");
  const name = label === "起" ? "完成起始" : "完成截止";
  return (
    <div data-field="">
      <span>{name}</span>
      <div className="grid gap-2 @min-[350px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Input
          type="date"
          className="px-2"
          aria-label={`${name}日期`}
          value={day}
          min="0001-01-01"
          max="9999-12-31"
          onChange={({ target }) => change(target.value && minute ? `${target.value}T${minute}` : target.value)}
        />
        <Input
          type="time"
          className="px-2"
          aria-label={`${name}时刻（可选）`}
          value={minute}
          disabled={!day}
          onChange={({ target }) => change(target.value ? `${day}T${target.value}` : day)}
        />
      </div>
    </div>
  );
}

function StationFilter() {
  const { station, stations, update, changeNotice } = useStation();
  const { sites, label, selectable } = stationOptions(stations);
  return (
    <Select
      value={station.id}
      disabled={Boolean(changeNotice)}
      onValueChange={(id) => {
        if (!changeNotice && selectable(id)) update({ stationId: id });
      }}
    >
      <SelectTrigger data-station="" aria-label="电站名称" title={label(station)} className="max-w-full">
        <SelectValue>{label(station)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {sites.map((site) => (
          <SelectItem key={site.id} value={site.id} disabled={!selectable(site.id)}>
            {label(site)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ArchiveFilters({
  filters,
  projects,
  subtypes = [],
  legacy,
  change,
  management,
}: {
  filters: Filters;
  projects?: string[];
  subtypes?: string[];
  legacy: boolean;
  change: (next: Filters) => void;
  management: boolean;
}) {
  const { mode, type, status, keyword, number, startDate, endDate } = filters;
  const byNumber = mode === "number";
  const numberHint = management ? "原票号或登记号，跨月回查" : "输入档案编号，跨月回查";
  const keywordHint = management ? "搜索编号或题名" : "搜索档案编号或名称";
  const options = (
    <div data-filters={management ? "options" : "archive"}>
      <div data-field="">
        项目部
        <Select
          value={filters.project}
          disabled={!projects?.length && filters.project === "all"}
          onValueChange={(value) => change({ ...filters, project: value })}
        >
          <SelectTrigger className="max-w-full" aria-label="项目部">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部项目部</SelectItem>
            {projects?.map((project) => (
              <SelectItem key={project} value={project}>
                {project}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {management && (
        <div data-field="">
          电站名称
          <StationFilter />
        </div>
      )}
      {management && (
        <div data-field="">
          资料来源
          <Select value={filters.source} onValueChange={(source) => change({ ...filters, source })}>
            <SelectTrigger aria-label="资料来源">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部来源</SelectItem>
              <SelectItem value="archive">来源档案</SelectItem>
              <SelectItem value="local">本地登记</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
      <div data-field="">
        类型
        {management ? (
          <Select
            value={filters.subtype ? `subtype:${filters.subtype}` : type}
            onValueChange={(value) => {
              const subtype = value.startsWith("subtype:") ? value.slice("subtype:".length) : "";
              change({ ...filters, type: subtype ? "all" : value, subtype });
            }}
          >
            <SelectTrigger aria-label="类型" className="max-w-full">
              <SelectValue>{filters.subtype || undefined}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部类型</SelectItem>
              {Object.entries(types).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
              {subtypes.length > 0 && (
                <SelectGroup>
                  <SelectLabel>本站细分票种</SelectLabel>
                  {subtypes.map((name) => (
                    <SelectItem key={name} value={`subtype:${name}`}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
            </SelectContent>
          </Select>
        ) : (
          <fieldset className="bg-muted/70 grid min-w-0 grid-cols-3 rounded-lg" aria-label="类型">
            {(["all", "work", "operation"] as const).map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                className="h-[36px] px-1"
                variant={type === value ? "outline" : "ghost"}
                aria-pressed={type === value}
                onClick={() => change({ ...filters, type: value })}
              >
                {value === "all" ? "全部" : types[value]}
              </Button>
            ))}
          </fieldset>
        )}
      </div>
      <div data-field="">
        档案状态
        <Select value={status} onValueChange={(value) => change({ ...filters, status: value })}>
          <SelectTrigger aria-label="档案状态">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            {Object.entries(statuses).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div data-field="">
        检索方式
        <Select value={mode} onValueChange={(value) => change({ ...filters, mode: value })}>
          <SelectTrigger aria-label="检索方式">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="month">归档月份</SelectItem>
            <SelectItem value="range">归档日期范围</SelectItem>
            <SelectItem value="completed" disabled={legacy}>
              完成时间
            </SelectItem>
            <SelectItem value="number">编号回查</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
  return (
    <>
      {options}
      {mode === "month" && (
        <div data-field="" data-period="month">
          归档月份
          <MonthSelect />
        </div>
      )}
      {mode === "completed" && !legacy && (
        <div data-filters="period" data-period="completed">
          <CompletionBound
            label="起"
            value={filters.completedFrom}
            change={(completedFrom) => change({ ...filters, completedFrom })}
          />
          <CompletionBound
            label="止"
            value={filters.completedTo}
            change={(completedTo) => change({ ...filters, completedTo })}
          />
        </div>
      )}
      {mode === "range" && (
        <div data-filters="period" data-period="range">
          <label htmlFor="tickets-start-date" data-field="">
            归档开始日期
            <Input
              id="tickets-start-date"
              type="date"
              className="w-40"
              aria-label="归档开始日期"
              value={startDate}
              max={endDate || "9999-12-31"}
              onChange={(event) => change({ ...filters, startDate: event.target.value })}
            />
          </label>
          <label htmlFor="tickets-end-date" data-field="">
            归档截止日期
            <Input
              id="tickets-end-date"
              type="date"
              className="w-40"
              aria-label="归档结束日期"
              value={endDate}
              min={startDate || "0001-01-01"}
              max="9999-12-31"
              onChange={(event) => change({ ...filters, endDate: event.target.value })}
            />
          </label>
        </div>
      )}
      <div data-field="" data-keyword="">
        {byNumber ? "档案编号" : "关键字"}
        <div className="relative min-w-0">
          <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
          <Input
            type="search"
            aria-label={byNumber ? "跨月回查档案编号" : "按档案编号或名称查询"}
            placeholder={byNumber ? numberHint : keywordHint}
            className="text-foreground pl-8"
            value={byNumber ? number : keyword}
            maxLength={60}
            onChange={(event) => change({ ...filters, [byNumber ? "number" : "keyword"]: event.target.value })}
          />
        </div>
      </div>
    </>
  );
}
