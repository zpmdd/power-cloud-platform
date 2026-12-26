import { useState } from "react";

import { ChevronLeft, ChevronRight } from "lucide-react";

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

import { assetDevicePage } from "./asset-device-page";
import type { Asset, Model } from "./assets";

export type ModelListing = Omit<Model, "deviceIds"> & { deviceIds?: string[] | null };
type ModelRow = { model: Model; members: Asset[] };

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

// 两个列表使用相同的站点和筛选条件。读取之间若有设备调出或调入，应一起重读。
export function matchModelDevices(models: ModelListing[], devices: Asset[], stationId: string): ModelRow[] | undefined {
  if (!Array.isArray(models) || !Array.isArray(devices)) return;
  const groups = new Map<string, Map<string, Asset>>();
  const seen = new Set<string>();
  for (const device of devices) {
    if (device.stationId !== stationId || !hasText(device.id) || seen.has(device.id)) return;
    seen.add(device.id);
    const group = groups.get(device.model) ?? new Map<string, Asset>();
    group.set(device.id, device);
    groups.set(device.model, group);
  }

  const rows: ModelRow[] = [];
  for (const model of models) {
    if (!hasText(model?.model) || ("stationId" in model && model.stationId !== stationId)) return;
    const group = groups.get(model.model);
    if (!group || group.size !== model.deviceCount) return;
    // 旧响应若省略编号，仅在同一筛选结果中按型号、设备数核对后补齐。
    const ids = model.deviceIds ?? [...group.keys()];
    if (!Array.isArray(ids) || ids.length !== group.size || new Set(ids).size !== group.size) return;
    const members: Asset[] = [];
    for (const id of ids) {
      const device = group.get(id);
      if (!device) return;
      members.push(device);
    }
    rows.push({ model: { ...model, deviceIds: ids }, members });
    groups.delete(model.model);
  }
  if (groups.size) return;
  return rows;
}

function DeviceNames({ members }: { members: Asset[] }) {
  return (
    <ul className="space-y-1.5 [overflow-wrap:anywhere]">
      {members.map(({ id, name }) => (
        <li key={id}>
          <span className="whitespace-pre-wrap">{hasText(name) ? name : "未提供设备名称"}</span>
          <span className="text-muted-foreground block text-xs">{id}</span>
        </li>
      ))}
    </ul>
  );
}

export function modelMemberPage(members: Asset[], query: string, page: number) {
  const term = query.trim().toLowerCase();
  const devices = term
    ? members.filter(
        ({ id, name }) => id.toLowerCase().includes(term) || (hasText(name) && name.toLowerCase().includes(term)),
      )
    : members;
  return { ...assetDevicePage(devices, { devices, page }), total: devices.length };
}

function MemberBrowser({ members }: { members: Asset[] }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const { current, pages, rows, start, total } = modelMemberPage(members, query, page);
  return (
    <>
      <Input
        type="search"
        className="shrink-0"
        aria-label="在本型号中搜索设备编号或名称"
        placeholder="搜索设备编号或名称"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setPage(1);
        }}
      />
      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
        <span role="status">
          {total ? `第 ${start + 1}–${start + rows.length} 台，共 ${total} 台` : "没有匹配的设备，请修改搜索条件。"}
        </span>
        {pages > 1 && (
          <nav aria-label="型号内设备分页" className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label="上一页"
              aria-disabled={current === 1}
              className="aria-disabled:opacity-50"
              onClick={() => current > 1 && setPage(current - 1)}
            >
              <ChevronLeft />
            </Button>
            <select
              aria-label="型号内设备页码"
              className="border-input bg-background text-foreground h-7 min-w-0 rounded-md border px-1.5"
              value={current}
              onChange={(event) => setPage(Number(event.currentTarget.value))}
            >
              {Array.from({ length: pages }, (_, i) => i + 1).map((number) => (
                <option key={number} value={number}>
                  {number} / {pages} 页
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label="下一页"
              aria-disabled={current === pages}
              className="aria-disabled:opacity-50"
              onClick={() => current < pages && setPage(current + 1)}
            >
              <ChevronRight />
            </Button>
          </nav>
        )}
      </div>
      {total > 0 && (
        <section
          key={`${current}:${query}`}
          aria-label="匹配设备"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: 让键盘用户能聚焦并滚动本页设备清单。
          tabIndex={0}
          className="focus-visible:ring-ring min-h-20 overflow-y-auto rounded-md border p-3 focus-visible:ring-2"
        >
          <DeviceNames members={rows} />
        </section>
      )}
    </>
  );
}

const previewSize = 2;

export function ModelDeviceList({ members }: { members: Asset[] }) {
  if (members.length <= previewSize) return <DeviceNames members={members} />;
  const model = members[0].model;
  return (
    <>
      <DeviceNames members={members.slice(0, previewSize)} />
      <Dialog>
        <DialogTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="link"
            className="mt-1 px-0"
            aria-label={`查看全部 ${members.length} 台设备 · ${model}`}
          >
            查看全部 {members.length} 台
          </Button>
        </DialogTrigger>
        <DialogContent className="flex max-h-[90dvh] flex-col gap-3 overflow-y-auto sm:max-w-lg">
          <DialogHeader className="pr-7 [overflow-wrap:anywhere]">
            <DialogTitle>型号设备清单</DialogTitle>
            <DialogDescription>
              {model} · 当前筛选共 {members.length} 台
            </DialogDescription>
          </DialogHeader>
          <MemberBrowser members={members} />
        </DialogContent>
      </Dialog>
    </>
  );
}
