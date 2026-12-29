import { type ReactNode, useId, useRef, useState } from "react";

import { RefreshCw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { FilterField, filterGrid } from "../assets/filter-field";
import { useTableRows } from "../organization/list-tools";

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
}: {
  label: string;
  children: ReactNode;
  actions: ReactNode;
  selected: { id: string; name: string; code?: string }[];
  search: () => void;
  reset: () => void;
  refresh: () => void;
  pending: boolean;
}) {
  const { station, stations, changeNotice, update } = useStation();
  const sites = stationOptions(stations);
  const [open, setOpen] = useState(true);
  const form = useId();
  const result = useRef<HTMLDivElement>(null);
  const toggle = `${open ? "收起" : "展开"}${label}筛选`;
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
        <div className={filterGrid}>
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
                title={changeNotice || "同步切换工作台站点"}
                className="w-full min-w-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {sites.sites.map((site) => (
                  <SelectItem key={site.id} value={site.id} disabled={!sites.selectable(site.id)}>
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
        className="flex flex-wrap items-center gap-2 px-4 py-3 [&_button:not([data-size^=icon])]:min-h-[36px] [&_button:not([data-size^=icon])]:text-(length:--work-body)"
      >
        {actions}
        {selected.length ? (
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="secondary">
                查看本页已选 {selected.length} 项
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
        ) : (
          <span className="text-muted-foreground text-(length:--work-note)">本页已选 0 项</span>
        )}
        <div className="ml-auto flex gap-1.5">
          <Button
            size="icon-sm"
            variant="outline"
            aria-controls={form}
            aria-expanded={open}
            aria-label={toggle}
            title={toggle}
            onClick={() => setOpen(!open)}
          >
            <Search />
          </Button>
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
