import { type ReactNode, useId, useRef, useState } from "react";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { FilterField, filterGrid } from "../assets/filter-field";
import { FilterToggle, useTableRows } from "../organization/list-tools";

// 两份清单只勾选当前页。换页、数据重读或筛选改动后，旧勾选不参与工具栏操作。
export function useRegisterRows<T extends { id: string; name: string }>(rows: T[]) {
  const { visible, first, pager } = useTableRows(rows, {});
  const page = JSON.stringify(visible.map((row) => row.id));
  const [selection, setSelection] = useState({ page, ids: new Set<string>() });
  function clear() {
    setSelection({ page, ids: new Set() });
  }
  if (selection.page !== page) clear();
  const selected = visible.filter((row) => selection.ids.has(row.id));
  const all = (
    <input
      type="checkbox"
      aria-label="全选本页"
      disabled={!visible.length}
      checked={!!visible.length && selected.length === visible.length}
      ref={(node) => {
        if (node) node.indeterminate = selected.length > 0 && selected.length < visible.length;
      }}
      onChange={(event) =>
        setSelection({ page, ids: new Set(event.target.checked ? visible.map((row) => row.id) : []) })
      }
    />
  );
  function check(row: T) {
    return (
      <input
        type="checkbox"
        aria-label={`选择 ${row.name} · ${row.id}`}
        checked={selection.ids.has(row.id)}
        onChange={(event) => {
          const ids = new Set(selection.ids);
          if (event.target.checked) ids.add(row.id);
          else ids.delete(row.id);
          setSelection({ page, ids });
        }}
      />
    );
  }
  return {
    visible,
    pager,
    all,
    check,
    selected,
    one: selected.length === 1 ? selected[0] : undefined,
    clear,
    reset: () => {
      clear();
      first();
    },
  };
}

export function RegisterTools({
  label,
  children,
  actions,
  selected,
  search,
  reset,
  refresh,
  pending,
  filterVisibility,
  gridClassName = filterGrid,
}: {
  label: string;
  children: ReactNode;
  actions: ReactNode;
  selected: { id: string; name: string; code?: string }[];
  search: () => void;
  reset: () => void;
  refresh: () => void;
  pending: boolean;
  filterVisibility?: [boolean, (open: boolean) => void];
  gridClassName?: string;
}) {
  const { station, stations, changeNotice, update } = useStation();
  const sites = stationOptions(stations);
  const localVisibility = useState(true);
  const [open, setOpen] = filterVisibility ?? localVisibility;
  const form = useId();
  const result = useRef<HTMLDivElement>(null);
  return (
    <>
      <form
        id={form}
        hidden={!open}
        className="@container border-b p-4"
        onSubmit={(event) => {
          event.preventDefault();
          search();
          result.current?.focus();
        }}
      >
        <div className={gridClassName}>
          <FilterField label="电站名称">
            <Select
              value={station.id}
              disabled={!!changeNotice}
              onValueChange={(id) => {
                if (sites.selectable(id) && !changeNotice) update({ stationId: id });
              }}
            >
              <SelectTrigger
                aria-label="电站名称"
                title={changeNotice || `${sites.label(station)} · 同步切换工作台站点`}
                className="h-auto! w-full min-w-0 *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:wrap-anywhere *:data-[slot=select-value]:whitespace-normal"
              >
                <SelectValue>{sites.label(station)}</SelectValue>
              </SelectTrigger>
              <SelectContent position="popper" collisionPadding={8} className="max-w-[calc(100vw-16px)]">
                {sites.sites.map((site) => (
                  <SelectItem
                    key={site.id}
                    value={site.id}
                    disabled={!sites.selectable(site.id)}
                    className="wrap-anywhere whitespace-normal"
                  >
                    {sites.label(site)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterField>
          {children}
          <div className="[grid-column:-2/-1] flex justify-end gap-2">
            <Button type="submit" size="sm" className="min-w-[76px]">
              搜索
            </Button>
            <Button type="button" variant="outline" size="sm" className="min-w-[76px]" onClick={reset}>
              重置
            </Button>
          </div>
        </div>
      </form>
      <div
        ref={result}
        tabIndex={-1}
        className="flex flex-wrap items-center gap-[8px] px-[16px] py-[12px] [&_button:not([data-size^=icon])]:min-h-[36px] [&_button:not([data-size^=icon])]:px-[9px] [&_button:not([data-size^=icon])]:text-(length:--work-body)"
      >
        {actions}
        {selected.length > 0 && (
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="secondary" aria-label={`查看本页已选 ${selected.length} 项`}>
                已选 {selected.length} 项
              </Button>
            </PopoverTrigger>
            <PopoverContent className="max-h-[55dvh] overflow-y-auto text-sm wrap-anywhere" aria-label="本页已选">
              <strong>
                {station.name} · {label}
              </strong>
              <ol className="list-inside list-decimal space-y-1">
                {selected.map((row) => (
                  <li key={row.id}>
                    {row.name} · {row.code ?? row.id}
                  </li>
                ))}
              </ol>
            </PopoverContent>
          </Popover>
        )}
        <div className="ml-auto flex gap-1.5">
          <FilterToggle label={label} controls={form} open={open} onOpenChange={setOpen} />
          <Button size="icon-sm" variant="outline" aria-label={`刷新${label}`} title={`刷新${label}`} onClick={refresh}>
            <RefreshCw />
          </Button>
        </div>
      </div>
      {pending && (
        <p className="text-muted-foreground px-4 pb-2 text-(length:--work-body)" role="status">
          条件已改，当前结果尚未更新。
        </p>
      )}
    </>
  );
}

export function UnavailableDelete({ target, count }: { target?: string; count?: number }) {
  const label = `删除${target ?? `本页已选 ${count} 项`}（未开放）`;
  return (
    <span title={label}>
      <Button disabled size="sm" variant={target ? "ghost" : "outline"} aria-label={label}>
        删除
      </Button>
    </span>
  );
}
