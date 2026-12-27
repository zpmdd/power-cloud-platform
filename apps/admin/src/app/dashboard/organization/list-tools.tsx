import { type ReactNode, useId, useRef, useState } from "react";

import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, RefreshCw, RotateCcw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { PageNumbers } from "../_components/page-numbers";
import { useStation } from "../_components/scope";

// 原位重读各自的版本化目录，保留列表的筛选、页码和展开状态。
export function useListRefresh<T extends { stationId: string; version: number }>(
  resource: string,
  current: T | undefined,
  replace: (next: T) => void,
) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation({ readOnly: true });
  function refresh() {
    if (!current) return;
    void execute(async (signal) => {
      const next = await jsonRequest<T | null>(role, stationPath(station.id, resource), signal);
      if (next?.stationId !== station.id || next.version < current.version)
        throw new ApiError("目录站点或版本不符，请重新刷新。", 409);
      return next;
    }, replace);
  }
  return { busy, failure, refresh };
}

type ToolsProps = {
  label: string;
  summary: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  columns?: ReactNode;
  filtering: boolean;
  reset: () => void;
  refresh?: () => void;
  onSearch?: () => void;
};

type ToggleProps = { label: string; controls: string; open: boolean; onOpenChange: (open: boolean) => void };

export function FilterToggle({ label, controls, open, onOpenChange }: ToggleProps) {
  const toggle = `${open ? "收起" : "展开"}${label}筛选`;
  return (
    <Button
      type="button"
      variant="outline"
      size="icon-sm"
      aria-controls={controls}
      aria-expanded={open}
      title={toggle}
      aria-label={toggle}
      onClick={() => onOpenChange(!open)}
    >
      <Search />
    </Button>
  );
}

export function ListTools({
  label,
  summary,
  children,
  actions,
  columns,
  filtering,
  reset,
  refresh,
  onSearch,
}: ToolsProps) {
  const [open, setOpen] = useState(true);
  const id = useId();
  const result = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <form
        id={id}
        hidden={!open}
        className="border-b p-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSearch?.();
          result.current?.focus();
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          {children}
          <Button type="submit" size="sm" title="条件即时生效，定位到筛选结果">
            <Search /> 搜索
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={reset}>
            <RotateCcw /> 重置
          </Button>
        </div>
      </form>
      <div className="flex flex-wrap items-center gap-2 p-4">
        <h2 ref={result} tabIndex={-1} className="panel-title mr-1 min-w-0 wrap-anywhere">
          {summary}
          {filtering && !open && <span className="ml-2 text-xs text-(--series-primary)">已筛选</span>}
        </h2>
        {actions}
        <div className="ml-auto flex items-center gap-1.5">
          <FilterToggle label={label} controls={id} open={open} onOpenChange={setOpen} />
          <Button
            variant="outline"
            size="icon-sm"
            title={refresh ? `刷新${label}` : "请先处理未完成的修改"}
            aria-label={`刷新${label}`}
            disabled={!refresh}
            onClick={refresh}
          >
            <RefreshCw />
          </Button>
          {columns}
        </div>
      </div>
    </>
  );
}

export function RowInfo({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="icon-sm" variant="ghost" className="text-(--series-primary)" title={label} aria-label={label}>
          {icon}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-[65dvh] w-[min(22rem,88vw)] overflow-y-auto p-4 text-sm wrap-anywhere"
        aria-label={label}
      >
        <h3 className="font-medium">{label}</h3>
        {children}
      </PopoverContent>
    </Popover>
  );
}

type Position = { page: number; size: number };

export function useTableRows<T>(
  rows: T[],
  fields: Record<string, (item: T) => string>,
  retained?: { position: Position; move: (next: Position) => void },
) {
  const [sort, setSort] = useState({ name: "", descending: false });
  const [local, setLocal] = useState({ page: 1, size: 10 });
  const { page, size } = retained?.position ?? local;
  const move = retained?.move ?? setLocal;
  const setPage = (next: number) => move({ page: next, size });
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages);
  const field = fields[sort.name];
  const sorted = field
    ? [...rows].sort(
        (a, b) => field(a).localeCompare(field(b), "zh-CN", { numeric: true }) * (sort.descending ? -1 : 1),
      )
    : rows;
  function heading(name: string) {
    const active = sort.name === name;
    const direction = sort.descending ? "descending" : "ascending";
    const Arrow = sort.descending ? ArrowDown : ArrowUp;
    return (
      <th aria-sort={active ? direction : "none"}>
        <button
          type="button"
          className="inline-flex items-center gap-1"
          aria-label={`按${name}排序`}
          onClick={() => {
            setSort({ name: active && sort.descending ? "" : name, descending: active && !sort.descending });
            setPage(1);
          }}
        >
          {name}
          {active ? <Arrow className="size-3" /> : <ArrowUpDown className="size-3" />}
        </button>
      </th>
    );
  }
  const pager = (
    <div className="text-muted-foreground flex flex-wrap items-center justify-end gap-2 border-t px-4 py-2 text-xs tabular-nums">
      <span>共 {rows.length} 条</span>
      <select
        className="bg-background h-8 rounded-md border px-2"
        aria-label="每页条数"
        value={size}
        onChange={(event) => {
          move({ page: 1, size: Number(event.target.value) });
        }}
      >
        {[10, 20, 50].map((n) => (
          <option key={n} value={n}>
            {n} 条/页
          </option>
        ))}
      </select>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="上一页"
        disabled={current <= 1}
        onClick={() => setPage(current - 1)}
      >
        <ChevronLeft />
      </Button>
      <PageNumbers current={current} pages={pages} onChange={setPage} />
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="下一页"
        disabled={current >= pages}
        onClick={() => setPage(current + 1)}
      >
        <ChevronRight />
      </Button>
      {rows.length > 0 && (
        <form
          key={current}
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(Number(new FormData(event.currentTarget).get("page")));
          }}
        >
          <Input
            className="h-8 w-16"
            type="number"
            name="page"
            aria-label="前往页码"
            min={1}
            max={pages}
            defaultValue={current}
            required
          />
          <Button type="submit" variant="outline" size="sm">
            前往
          </Button>
        </form>
      )}
    </div>
  );
  return { visible: sorted.slice((current - 1) * size, current * size), first: () => setPage(1), heading, pager };
}
