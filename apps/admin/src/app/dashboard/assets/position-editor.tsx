import { type MouseEvent, useState } from "react";

import { cn } from "cn";
import { LockKeyhole, LockKeyholeOpen, MapPin, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { RunState } from "./asset-tables";
import {
  type Asset,
  asPercent,
  type Point,
  type PositionChange,
  pointFromPercent,
  positionLabel,
  savePosition,
} from "./assets";

type PositionProps = {
  asset: Asset;
  devices: Asset[];
  select: (id: string) => void;
  open: (id: string) => void;
  refresh: () => void;
};

function StationGrid({
  asset,
  devices,
  select,
  preview,
  disabled,
  place,
}: Pick<PositionProps, "asset" | "devices" | "select"> & {
  preview: Point | null;
  disabled: boolean;
  place?: (point: Point) => void;
}) {
  function pick(event: MouseEvent<HTMLButtonElement>) {
    if (!place) return;
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
    if (event.detail === 0) place({ x: 0.5, y: 0.5 });
    else place({ x: ratio((event.clientX - box.left) / box.width), y: ratio((event.clientY - box.top) / box.height) });
  }
  return (
    <div className="bg-muted/20 min-w-0 rounded-lg border p-3">
      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
        <span className="text-foreground flex items-center gap-1.5 font-medium">
          <MapPin className="size-4" />
          虚构站内示意图
        </span>
        <span>仅显示筛选范围内的标注</span>
      </div>
      <div className="mt-7 mr-6 mb-11 ml-11">
        <div
          className="bg-card text-muted-foreground ring-border relative aspect-[5/3] max-h-[24rem] min-h-48 w-full text-[0.6875rem] tabular-nums ring-1"
          style={{
            backgroundImage:
              "linear-gradient(to right, var(--border) 1px, transparent 1px), linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
            backgroundSize: "10% 10%",
          }}
        >
          {["0%", "50%", "100%"].map((label) => (
            <span key={label} className="pointer-events-none" aria-hidden>
              <span className="absolute top-full mt-5 -translate-x-1/2" style={{ left: label }}>
                {label}
              </span>
              <span className="absolute right-full mr-5 -translate-y-1/2" style={{ top: label }}>
                {label}
              </span>
            </span>
          ))}
          {place && (
            <button
              type="button"
              aria-label="点击网格预览位置，按回车预览中心点"
              onClick={pick}
              className="focus-visible:ring-ring absolute inset-0 size-full cursor-crosshair! focus-visible:ring-2"
            />
          )}
          {devices.map((device) => {
            const selected = device.id === asset.id;
            const point = selected ? preview : device.position;
            if (!point) return null;
            const title = `${device.name} · ${device.id}${device.locked ? " · 已锁定" : ""}`;
            return (
              <button
                key={device.id}
                type="button"
                title={title}
                aria-label={title}
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => select(device.id)}
                className={cn(
                  "bg-card absolute grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-current text-xs font-semibold shadow-sm hover:z-20 focus-visible:z-20",
                  device.status === "warning" ? "text-amber-800 dark:text-amber-300" : "text-(--series-secondary)",
                  selected &&
                    "z-10 border-(--series-primary) bg-(--series-primary) text-white ring-4 ring-(--series-primary)/20 dark:text-black",
                )}
                style={{ left: `${asPercent(point.x)}%`, top: `${asPercent(point.y)}%` }}
              >
                {device.id.replace(`${device.stationId}-`, "")}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-(--series-primary)" />
          当前设备
        </span>
        <RunState status="normal" />
        <RunState status="warning" />
      </div>
    </div>
  );
}

export function PositionEditor({ asset, devices, select, open, refresh }: PositionProps) {
  const { role, station } = useStation();
  const { busy, execute, failure } = useOperation();
  const initialX = asset.position ? asPercent(asset.position.x) : "";
  const initialY = asset.position ? asPercent(asset.position.y) : "";
  const [x, setX] = useState(initialX);
  const [y, setY] = useState(initialY);
  const [clearing, setClearing] = useState(false);
  const dirty = x !== initialX || y !== initialY || clearing;
  const point = pointFromPercent(x, y);
  const operator = role === "operator" && asset.stationId === station.id;
  const disabled = busy || Boolean(failure?.conflict);
  const editable = operator && !asset.locked && !disabled && !clearing;

  function place(next: Point) {
    setX(asPercent(next.x));
    setY(asPercent(next.y));
  }

  function write(change: PositionChange, message: string) {
    if (!operator || disabled) return;
    void execute(
      (signal) => savePosition(role, asset, change, signal),
      (saved) => {
        toast.success(`${saved.name} · ${message}`, { description: `${positionLabel(saved)} · V${saved.version}` });
        refresh();
      },
    );
  }

  return (
    <section className="space-y-3 border-t p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={asset.id} onValueChange={select} disabled={busy || dirty}>
          <SelectTrigger aria-label="选择标注设备" className="max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" collisionPadding={8}>
            {devices.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name} · {item.id}
                {!item.marked && " · 未标注"}
                {item.locked && " · 已锁定"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <RunState status={asset.status} />
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => open(asset.id)}>
          台账详情
        </Button>
      </div>
      <div className="grid gap-4 @3xl:grid-cols-[minmax(0,1fr)_15rem]">
        <StationGrid
          asset={asset}
          devices={devices}
          select={select}
          disabled={busy || dirty}
          preview={clearing ? null : (point ?? asset.position)}
          place={editable ? place : undefined}
        />
        <div className="space-y-3 text-[0.8125rem]">
          <h3 className="panel-title">位置标注 · {asset.areaName}</h3>
          <div className="space-y-1">
            <p className="text-muted-foreground">
              当前位置 · V{asset.version}
              {asset.locked && " · 已锁定"}
            </p>
            <p className="font-medium tabular-nums">{positionLabel(asset)}</p>
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed">
            以图左上角为原点，X 向右，Y 向下。只保存相对百分比，不改变所属区域。
          </p>
          {!operator && <p>当前角色只读，运行员可标注位置。</p>}
          {operator && asset.locked && <p>位置已锁定，请先解锁再移动或清除。</p>}
          {operator && !asset.locked && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label htmlFor="asset-position-x" className="space-y-1">
                  X（%）
                  <Input
                    id="asset-position-x"
                    inputMode="decimal"
                    value={x}
                    disabled={!editable}
                    placeholder="0–100"
                    maxLength={16}
                    className="tabular-nums"
                    onChange={(e) => setX(e.target.value)}
                  />
                </label>
                <label htmlFor="asset-position-y" className="space-y-1">
                  Y（%）
                  <Input
                    id="asset-position-y"
                    inputMode="decimal"
                    value={y}
                    disabled={!editable}
                    placeholder="0–100"
                    maxLength={16}
                    className="tabular-nums"
                    onChange={(e) => setY(e.target.value)}
                  />
                </label>
              </div>
              {!dirty && <p className="text-muted-foreground text-xs">点击网格空白处或填写百分比可预览标注。</p>}
              {dirty && !clearing && !point && (
                <p role="alert" className="text-destructive text-xs">
                  请输入 0 至 100 的两个数，最多 6 位小数。
                </p>
              )}
              {dirty && point && !clearing && (
                <p role="status" className="text-xs text-(--series-primary)">
                  预览尚未保存，切换页签或筛选将放弃预览。
                </p>
              )}
              {clearing && (
                <p role="alert" className="text-destructive">
                  确认清除 {asset.name} 的标注？
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {clearing ? (
                  <Button
                    variant="destructive"
                    disabled={disabled}
                    onClick={() => write({ x: null, y: null }, "已清除标注")}
                  >
                    确认清除
                  </Button>
                ) : (
                  <Button
                    disabled={disabled || !dirty || !point}
                    onClick={() => {
                      if (point) write(point, "位置已保存");
                    }}
                  >
                    {busy ? "正在保存…" : "保存位置"}
                  </Button>
                )}
                {dirty && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setX(initialX);
                      setY(initialY);
                      setClearing(false);
                    }}
                  >
                    <RotateCcw />
                    撤销
                  </Button>
                )}
              </div>
            </>
          )}
          {operator && asset.marked && !dirty && (
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => write({ locked: !asset.locked }, asset.locked ? "位置已解锁" : "位置已锁定")}
              >
                {asset.locked ? <LockKeyholeOpen /> : <LockKeyhole />}
                {asset.locked ? "解锁位置" : "锁定位置"}
              </Button>
              {!asset.locked && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  disabled={disabled}
                  onClick={() => setClearing(true)}
                >
                  清除标注
                </Button>
              )}
            </div>
          )}
          <Failure failure={failure} onRefresh={refresh} />
        </div>
      </div>
    </section>
  );
}
