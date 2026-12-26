import { useRef, useState } from "react";

import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

import { devicePageSize, searchDevicePage } from "./asset-device-page";
import { RunState } from "./asset-tables";
import type { Asset } from "./assets";

type SearchState = { devices: Asset[]; query: string; page: number };

export function MapDevicePicker({
  label,
  asset,
  devices,
  disabled,
  verified,
  select,
}: {
  label: string;
  asset: Asset;
  devices: Asset[];
  disabled: boolean;
  verified: boolean;
  select: (id: string) => void;
}) {
  const [search, setSearch] = useState<SearchState>();
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<{ panel: Element; id: string } | null>(null);
  if (search && (disabled || search.devices !== devices)) setSearch(undefined);
  const results = search && searchDevicePage(devices, search.query, search.page);

  function choose(item: Asset) {
    if (disabled) return;
    // 换设备会重建编辑器，关闭后从原页签找新触发按钮。
    const panel = trigger.current?.closest('[role="tabpanel"]');
    if (panel && item.id !== asset.id) pending.current = { panel, id: item.id };
    setSearch(undefined);
    select(item.id);
  }
  function caption(item: Asset) {
    return `${item.name} · ${item.id}${verified && !item.marked ? " · 未标注" : ""}${verified && item.locked ? " · 已锁定" : ""}`;
  }

  return (
    <Dialog
      open={!!search}
      onOpenChange={(open) => {
        if (!open || disabled) return setSearch(undefined);
        const index = devices.findIndex((item) => item.id === asset.id);
        setSearch({ devices, query: "", page: Math.floor(index / devicePageSize) + 1 });
      }}
    >
      <DialogTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="outline"
          disabled={disabled}
          data-device-picker={asset.id}
          aria-label={label}
          aria-description={caption(asset)}
          className="h-auto max-w-full min-w-0 py-1.5 text-left whitespace-normal"
        >
          <Search />
          <span className="min-w-0 wrap-anywhere">{caption(asset)}</span>
        </Button>
      </DialogTrigger>
      {search && results && (
        <DialogContent
          className="max-h-[90dvh] grid-cols-1 gap-3 overflow-y-auto sm:max-w-md"
          onCloseAutoFocus={(event) => {
            const target = pending.current;
            if (!target) return;
            pending.current = null;
            const next = target.panel.querySelector<HTMLButtonElement>("button[data-device-picker]");
            if (next?.dataset.devicePicker === target.id) {
              event.preventDefault();
              next.focus({ preventScroll: true });
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>在当前筛选范围内查找，只有一条结果时可按回车选择。</DialogDescription>
          </DialogHeader>
          <Input
            type="search"
            aria-label="查找设备编号或名称"
            placeholder="输入设备编号或名称"
            value={search.query}
            onChange={(event) => setSearch({ devices, query: event.target.value, page: 1 })}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                event.keyCode !== 229 &&
                results.total === 1
              ) {
                event.preventDefault();
                choose(results.rows[0]);
              }
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
            <span role="status">{results.total ? `匹配 ${results.total} 台` : "没有匹配设备，请修改查询。"}</span>
            {results.pages > 1 && (
              <select
                aria-label="匹配设备页码"
                className="border-input bg-background h-7 max-w-full rounded-md border px-1.5"
                value={results.current}
                onChange={(event) => setSearch({ ...search, page: Number(event.currentTarget.value) })}
              >
                {Array.from({ length: results.pages }, (_, i) => i + 1).map((page) => (
                  <option key={page} value={page}>
                    {page} / {results.pages} 页
                  </option>
                ))}
              </select>
            )}
          </div>
          <div
            key={JSON.stringify([search.query, results.current])}
            className="grid max-h-[50dvh] min-w-0 gap-1.5 overflow-y-auto overscroll-contain p-1 not-empty:min-h-20"
          >
            {results.rows.map((item) => (
              <Button
                type="button"
                key={item.id}
                variant="outline"
                aria-pressed={asset.id === item.id}
                onClick={() => choose(item)}
                className="h-auto w-full min-w-0 flex-wrap justify-between gap-1 px-2 py-1.5 text-left text-xs whitespace-normal"
              >
                <span className="min-w-0 wrap-anywhere">
                  {caption(item)}
                  {asset.id === item.id && " · 当前"}
                </span>
                <RunState status={item.status} />
              </Button>
            ))}
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
