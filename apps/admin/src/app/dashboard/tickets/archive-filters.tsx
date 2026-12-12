import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { MonthSelect } from "../_components/controls";

export const types = { work: "工作票", operation: "操作票" };
export const statuses = { archived: "已归档", voided: "已作废" };

export const initialFilters = {
  mode: "month",
  type: "all",
  status: "all",
  startDate: "",
  endDate: "",
  keyword: "",
  number: "",
};

type Filters = typeof initialFilters;

export function archiveQuery(filters: Filters, month: string): { query?: string; hint?: string; error?: string } {
  const { mode, type, status, startDate, endDate, keyword, number } = filters;
  const params = new URLSearchParams();
  if (type !== "all") params.set("type", type);
  if (status !== "all") params.set("status", status);
  if (mode === "number") {
    if (!number.trim()) return { hint: "输入完整或部分档案编号，回查本站所有月份。" };
    params.set("number", number.trim());
  } else {
    if (keyword.trim()) params.set("q", keyword.trim());
    if (mode === "month") {
      params.set("month", month);
    } else {
      if (!startDate && !endDate) return { hint: "请选择开始日期或结束日期，可跨月查询。" };
      if (startDate && endDate && startDate > endDate) return { error: "开始日期不能晚于结束日期。" };
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);
    }
  }
  return { query: params.toString() };
}

export function ArchiveFilters({
  filters,
  change,
  reset,
}: {
  filters: Filters;
  change: (next: Filters) => void;
  reset: () => void;
}) {
  const { mode, type, status, keyword, number, startDate, endDate } = filters;
  const byNumber = mode === "number";
  return (
    <div className="space-y-3 px-3 py-3 @xl:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="bg-muted/70 inline-flex rounded-lg p-1">
          {(["all", "work", "operation"] as const).map((value) => (
            <Button
              key={value}
              size="sm"
              variant={type === value ? "outline" : "ghost"}
              aria-pressed={type === value}
              onClick={() => change({ ...filters, type: value })}
            >
              {value === "all" ? "全部" : types[value]}
            </Button>
          ))}
        </div>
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
        <Button size="sm" variant="ghost" onClick={reset}>
          重置筛选
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={mode} onValueChange={(value) => change({ ...filters, mode: value })}>
          <SelectTrigger aria-label="检索方式">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="month">按月查询</SelectItem>
            <SelectItem value="range">日期范围</SelectItem>
            <SelectItem value="number">编号回查</SelectItem>
          </SelectContent>
        </Select>
        {mode === "month" && <MonthSelect />}
        {mode === "range" && (
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <label htmlFor="tickets-start-date" className="flex max-w-full items-center gap-2 text-sm">
              <span className="shrink-0">起</span>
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
            <label htmlFor="tickets-end-date" className="flex max-w-full items-center gap-2 text-sm">
              <span className="shrink-0">止</span>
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
        <div className="relative min-w-0 grow basis-52 @2xl:max-w-xs">
          <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
          <Input
            type="search"
            aria-label={byNumber ? "跨月回查档案编号" : "按档案编号或名称查询"}
            placeholder={byNumber ? "输入档案编号，跨月回查" : "搜索档案编号或名称"}
            className="pl-8"
            value={byNumber ? number : keyword}
            maxLength={60}
            onChange={(event) => change({ ...filters, [byNumber ? "number" : "keyword"]: event.target.value })}
          />
        </div>
      </div>
    </div>
  );
}
