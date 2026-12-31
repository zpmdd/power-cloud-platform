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

import { restoreButtonFocus } from "../_components/return-focus";
import { devicePageSize, searchDevicePage } from "./asset-device-page";
import { RunState } from "./asset-run-state";
import type { Asset } from "./assets";

type SearchState = { devices: Asset[]; query: string; page: number };

// 面板切换时外层节点可能一直挂载。按当前页签关联的面板找选择框。
export function focusLocatedDevice(tab: HTMLButtonElement | null, id: string) {
  if (!tab?.isConnected || tab.getAttribute("aria-selected") !== "true") return;
  const panelId = tab.getAttribute("aria-controls");
  focusDevicePicker(panelId ? tab.ownerDocument.getElementById(panelId) : null, id, tab);
}

export function focusDevicePicker(panel: Element | null, id: string, tab?: HTMLButtonElement | null) {
  const picker = panel?.querySelector<HTMLButtonElement>("button[data-device-picker]");
  for (const target of [picker?.dataset.devicePicker === id ? picker : null, tab]) {
    if (!target) continue;
    const doc = target.ownerDocument;
    if (doc.activeElement !== doc.body) return;
    restoreButtonFocus(target);
    if (doc.activeElement === target) {
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
  }
}

type PickerProps = {
  label: string;
  devices: Asset[];
  select: (id: string) => void;
} & (
  | { allowAll?: false; asset: Asset; disabled: boolean; verified: boolean }
  | { allowAll: true; asset?: Asset; disabled?: never; verified?: never }
);

export function MapDevicePicker({
  label,
  asset,
  devices,
  allowAll,
  disabled = false,
  verified = false,
  select,
}: PickerProps) {
  const [search, setSearch] = useState<SearchState>();
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<{ panel: Element; id: string } | null>(null);
  if (search && (disabled || search.devices !== devices)) setSearch(undefined);
  const results = search && searchDevicePage(devices, search.query, search.page);

  function choose(id: string) {
    if (disabled) return;
    const panel = trigger.current?.closest('[role="tabpanel"]');
    if (!allowAll && panel && id !== asset.id) pending.current = { panel, id };
    setSearch(undefined);
    select(id);
  }
  function caption(item: Asset) {
    return `${item.name} · ${item.id}${verified && !item.marked ? " · 未标注" : ""}${verified && item.locked ? " · 已锁定" : ""}`;
  }

  const selected = asset ? caption(asset) : "全部设备";
  return (
    <Dialog
      open={!!search}
      onOpenChange={(open) => {
        if (!open || disabled) return setSearch(undefined);
        const index = asset ? devices.findIndex((item) => item.id === asset.id) : 0;
        setSearch({ devices, query: "", page: Math.floor(index / devicePageSize) + 1 });
      }}
    >
      <DialogTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="outline"
          disabled={disabled}
          data-device-picker={allowAll ? undefined : asset.id}
          aria-label={label}
          aria-description={selected}
          className="h-auto max-w-full min-w-0 py-1.5 text-left whitespace-normal"
        >
          <Search />
          <span className="min-w-0 wrap-anywhere">{selected}</span>
        </Button>
      </DialogTrigger>
      {search && results && (
        <DialogContent
          className="max-h-[90dvh] grid-cols-1 gap-3 overflow-y-auto sm:max-w-lg"
          onCloseAutoFocus={(event) => {
            const target = pending.current;
            if (!target) return;
            pending.current = null;
            event.preventDefault();
            focusDevicePicker(target.panel, target.id);
          }}
        >
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>当前筛选范围 · {devices.length} 台</DialogDescription>
          </DialogHeader>
          <Input
            type="search"
            aria-label="查找设备编号或名称"
            placeholder="设备编号或名称"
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
                choose(results.rows[0].id);
              }
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-(length:--work-note) tabular-nums">
            {allowAll && (
              <Button type="button" size="sm" variant="outline" aria-pressed={!asset} onClick={() => choose("")}>
                全部设备
              </Button>
            )}
            <span role="status">{results.total ? `匹配 ${results.total} 台` : "没有匹配的设备"}</span>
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
                aria-pressed={asset?.id === item.id}
                onClick={() => choose(item.id)}
                className="h-auto w-full min-w-0 flex-wrap justify-between gap-1 px-3 py-2 text-left whitespace-normal text-(length:--work-body)"
              >
                <span className="min-w-0 wrap-anywhere">
                  {caption(item)}
                  {asset?.id === item.id && " · 当前"}
                </span>
                {!allowAll && <RunState status={item.status} />}
              </Button>
            ))}
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
