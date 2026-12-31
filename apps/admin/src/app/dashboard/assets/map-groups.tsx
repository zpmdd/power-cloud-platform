import { useRef, useState } from "react";

import { cn } from "cn";
import { CircleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

import type { MapMarker, markerGroups } from "./asset-map";
import { RunState } from "./asset-tables";
import { asPercent, type Point, pointLabel } from "./assets";

type Group = NonNullable<ReturnType<typeof markerGroups>>[number];
type Selection = { selected?: string; locate: (marker: MapMarker) => void };
const pageSize = 8;
const labelOffsets = [
  [0, 0],
  [0, 30],
  [0, -30],
  [-24, -30],
  [24, -30],
  [-24, 30],
  [24, 30],
  [0, 4],
  [0, -4],
];

// 优先沿用首个无碰撞位置。窄图放不下时，选与最近标记间隔最大的位置。
export function groupOffset({ x, y }: Point, size: { width: number; height: number }, anchors: Point[]) {
  let best = labelOffsets[0];
  let clearance = -1;
  for (const offset of labelOffsets) {
    const [left, top] = offset;
    const gap = Math.min(
      ...anchors.map((p) => {
        // 控制点有短标签，设备长编号需多留半个标记的宽度，避免聚焦环压住两侧文字。
        const spacing = "label" in p ? 50 : 64;
        return Math.max(
          Math.abs((p.x - x) * size.width - left) / spacing,
          Math.abs((p.y - y) * size.height - top) / 30,
        );
      }),
    );
    if (gap >= 1) return offset;
    if (gap > clearance) {
      best = offset;
      clearance = gap;
    }
  }
  return best;
}

export function focusMapDevice(panel: Element, id: string) {
  const pin = panel.querySelector<HTMLButtonElement>('button[data-device-id][aria-pressed="true"]');
  if (pin?.dataset.deviceId !== id) return;
  pin.focus({ preventScroll: true });
  pin.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function GroupMembers({ members, selected, locate }: Selection & { members: MapMarker[] }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const keyword = query.trim().toLowerCase();
  const matches = members.filter(({ item }) => `${item.id} ${item.name}`.toLowerCase().includes(keyword));
  const pages = Math.ceil(matches.length / pageSize);
  const current = Math.min(page, Math.max(0, pages - 1));
  const start = current * pageSize;
  function changePage(next: number) {
    if (next >= 0 && next < pages) setPage(next);
  }
  return (
    <>
      <Input
        aria-label="组内查找设备"
        placeholder="输入设备编号或名称"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPage(0);
        }}
      />
      <div className="grid min-w-0 gap-1.5">
        {!matches.length && <p role="status">组内没有匹配的设备</p>}
        {matches.slice(start, start + pageSize).map((marker) => {
          const { item, point, control } = marker;
          return (
            <DialogClose key={item.id} asChild>
              <Button
                type="button"
                variant="outline"
                aria-pressed={selected === item.id}
                className="h-auto w-full min-w-0 flex-wrap justify-between gap-1 px-3 py-2 text-left whitespace-normal text-(length:--work-body)"
                onClick={() => locate(marker)}
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {item.id} · {item.name}
                  {selected === item.id && " · 当前"}
                  {item.locked && " · 已锁定"}
                  <span className="text-muted-foreground block">
                    {item.areaName} · {pointLabel(point)}
                    {control && ` · 与 ${control} 同址`}
                  </span>
                </span>
                <RunState status={item.status} />
              </Button>
            </DialogClose>
          );
        })}
      </div>
      {pages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-disabled={!current}
            className="aria-disabled:opacity-50"
            onClick={() => changePage(current - 1)}
          >
            上一页
          </Button>
          <span role="status">
            {current + 1} / {pages} 页 · {matches.length} 台
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-disabled={current + 1 >= pages}
            className="aria-disabled:opacity-50"
            onClick={() => changePage(current + 1)}
          >
            下一页
          </Button>
        </div>
      )}
    </>
  );
}

export function MapGroup({
  group,
  index,
  disabled,
  selected,
  locate,
  size,
  anchors,
}: Selection & {
  group: Group;
  index: number;
  disabled: boolean;
  size: { width: number; height: number };
  anchors: Point[];
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<{ panel: Element; id: string } | null>(null);
  const { x, y, members } = group;
  const warnings = members.filter(({ item }) => item.status === "warning").length;
  const controls = [...new Set(members.flatMap((m) => (m.control ? [m.control] : [])))];
  const label =
    `第 ${index} 组 · ${members.length} 台 · 告警 ${warnings} 台` +
    (controls.length ? ` · 含与 ${controls.join("、")} 同址的设备` : "");
  const [dx, dy] = groupOffset(group, size, anchors);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="outline"
          disabled={disabled}
          size="sm"
          title={label}
          aria-label={label}
          data-marker-count={members.length}
          style={{ left: `calc(${asPercent(x)}% + ${dx}px)`, top: `calc(${asPercent(y)}% + ${dy}px)` }}
          className={cn(
            "bg-card dark:bg-card absolute min-w-9 -translate-x-1/2 -translate-y-1/2 gap-1 rounded-full px-2 font-semibold tabular-nums shadow-sm hover:z-20 focus-visible:z-20",
            warnings
              ? "border-amber-700 text-amber-800 dark:border-amber-300 dark:text-amber-300"
              : "text-(--series-secondary)",
          )}
        >
          {warnings > 0 && <CircleAlert aria-hidden />}
          {members.length}
          {!!controls.length && (
            <span className="text-[0.625rem]">
              {controls[0]}
              {controls.length > 1 && "等"}
            </span>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[85dvh] grid-cols-1 gap-3 overflow-y-auto sm:max-w-lg"
        onCloseAutoFocus={(event) => {
          const target = pending.current;
          if (!target) return;
          pending.current = null;
          event.preventDefault();
          focusMapDevice(target.panel, target.id);
        }}
      >
        <DialogHeader>
          <DialogTitle>
            第 {index} 组 · {members.length} 台设备
          </DialogTitle>
          <DialogDescription>告警 {warnings} 台</DialogDescription>
        </DialogHeader>
        <GroupMembers
          members={members}
          selected={selected}
          locate={(marker) => {
            // 选设备会重建网格和触发按钮，关窗后从原页签找新标记。
            const panel = trigger.current?.closest('[role="tabpanel"]');
            if (panel) pending.current = { panel, id: marker.item.id };
            locate(marker);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
