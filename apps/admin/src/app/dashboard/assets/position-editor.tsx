import { type MouseEvent, useLayoutEffect, useRef, useState } from "react";

import { cn } from "cn";
import { Eye, EyeOff, LockKeyhole, LockKeyholeOpen, MapPin, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { AreaFrames, AreaKey, buildAreaFrames, validPositions } from "./area-frames";
import { RunState } from "./asset-tables";
import {
  type Area,
  type Asset,
  asPercent,
  flattenAreas,
  type Point,
  type PositionChange,
  pointFromPercent,
  positionLabel,
  savePosition,
} from "./assets";

type Display = { zoom: number; markers: boolean; areas: boolean };
type GridProps = {
  asset?: Asset;
  devices: Asset[];
  select: (id: string) => void;
  display: Display;
  update: (patch: Partial<Display>) => void;
  selectedArea: Area;
  root: Area;
  positions: { data?: Asset[]; error?: string; reload: () => void };
};
type Actions = {
  open: (id: string) => void;
  refresh: () => void;
  reportEdit: (notice?: string) => void;
};

function StationGrid({
  asset,
  devices,
  select,
  preview = null,
  disabled = false,
  place,
  display: { zoom, markers: visible, areas },
  update,
  root,
  selectedArea,
  positions,
}: GridProps & {
  preview?: Point | null;
  disabled?: boolean;
  place?: (point: Point) => void;
}) {
  const [isolated, isolate] = useState("");
  const frames = positions.data && buildAreaFrames(root, selectedArea, positions.data, devices);
  const frameError = positions.error ?? (positions.data && !frames ? "区域与已保存点位不一致，请重新读取区域资料" : "");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const viewport = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const focus = useRef<Point | null>(null);
  function resize(next: number) {
    focus.current = preview;
    update({ zoom: next });
  }
  useLayoutEffect(() => {
    const plane = grid.current;
    if (!plane) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(plane);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const frame = viewport.current;
    const plane = grid.current;
    if (!frame || !plane) return;
    const point = focus.current ?? asset?.position ?? { x: 0.5, y: 0.5 };
    frame.scrollLeft = zoom === 100 ? 0 : plane.offsetLeft + point.x * plane.clientWidth - frame.clientWidth / 2;
    frame.scrollTop = zoom === 100 ? 0 : plane.offsetTop + point.y * plane.clientHeight - frame.clientHeight / 2;
    focus.current = null;
  }, [zoom, asset?.position]);

  const markers = devices.flatMap((item) => {
    const point = item.id === asset?.id ? preview : item.position;
    return point ? [{ item, point }] : [];
  });
  const overlaps = markers.filter(
    ({ item, point }) =>
      size.width &&
      markers.some(
        (other) =>
          other.item.id !== item.id &&
          Math.hypot((point.x - other.point.x) * size.width, (point.y - other.point.y) * size.height) < 30,
      ),
  );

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
        <span className="text-foreground flex min-w-0 items-center gap-1.5 font-medium">
          <MapPin className="size-4" />
          虚构站内示意图 · {selectedArea === root ? "全站" : selectedArea.name}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="outline" size="sm" aria-pressed={areas} onClick={() => update({ areas: !areas })}>
            {areas ? <EyeOff /> : <Eye />}
            {areas ? "隐藏区域" : "显示区域"}
          </Button>
          <Button variant="outline" size="sm" aria-pressed={visible} onClick={() => update({ markers: !visible })}>
            {visible ? <EyeOff /> : <Eye />}
            {visible ? "隐藏设备" : "显示设备"}
          </Button>
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={zoom <= 100}
              onClick={() => resize(zoom - 50)}
              aria-label="缩小示意图"
            >
              <ZoomOut />
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="w-14 tabular-nums"
              title="恢复原始比例"
              aria-label={`当前缩放 ${zoom}%，恢复原始比例`}
              onClick={() => resize(100)}
            >
              {zoom}%
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={zoom >= 300}
              onClick={() => resize(zoom + 50)}
              aria-label="放大示意图"
            >
              <ZoomIn />
            </Button>
          </div>
        </div>
      </div>
      <div
        ref={viewport}
        className="relative h-[clamp(16rem,54cqi,28rem)] overflow-auto overscroll-contain pt-7 pr-7 pb-12 pl-14"
      >
        <div
          ref={grid}
          className="bg-card text-muted-foreground ring-border relative text-[0.6875rem] tabular-nums ring-1"
          style={{
            width: `${zoom}%`,
            height: `${zoom}%`,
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
          {areas && frames && (
            <AreaFrames
              frames={frames}
              focus={isolated}
              size={size}
              points={visible ? markers.map(({ point }) => point) : []}
            />
          )}
          {place && visible && (
            <button
              type="button"
              aria-label="点击网格预览位置，按回车预览中心点"
              onClick={pick}
              className="focus-visible:ring-ring absolute inset-0 size-full cursor-crosshair! focus-visible:ring-2"
            />
          )}
          {visible &&
            markers.map(({ item: device, point }) => {
              const selected = device.id === asset?.id;
              const title = `${device.name} · ${device.id} · ${device.areaName}${device.locked ? " · 已锁定" : ""}`;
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
                  {overlaps.some((other) => other.item === device) && (
                    <span
                      aria-hidden
                      className="bg-foreground text-background absolute -top-2 -right-2 rounded-full px-1 text-[0.625rem] leading-4"
                    >
                      叠
                    </span>
                  )}
                </button>
              );
            })}
        </div>
      </div>
      {visible && overlaps.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span>标记重叠，可在此选择</span>
          {overlaps.map(({ item, point }) => (
            <Button
              key={item.id}
              disabled={disabled}
              size="xs"
              variant={asset?.id === item.id ? "default" : "outline"}
              aria-pressed={asset?.id === item.id}
              title={`${item.name} · X ${asPercent(point.x)}% · Y ${asPercent(point.y)}%`}
              onClick={() => select(item.id)}
            >
              {item.id} · {item.areaName}
              {item.locked && <LockKeyhole aria-label="已锁定" />}
            </Button>
          ))}
        </div>
      )}
      {visible && markers.length > 0 ? (
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs">
          {preview && (
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-(--series-primary)" />
              当前设备
            </span>
          )}
          <RunState status="normal" />
          <RunState status="warning" />
          <span className="text-muted-foreground">{zoom > 100 ? "滚动查看其他点位" : "仅显示筛选范围内的标注"}</span>
        </div>
      ) : (
        <p role="status" className="text-muted-foreground text-center text-xs">
          {visible ? "当前筛选范围内没有可显示的设备标记。" : "已隐藏全部标记，显示后可在图上选择设备或预览位置。"}
        </p>
      )}
      {areas && frames && <AreaKey frames={frames} focus={isolated} change={isolate} />}
      {areas && frameError && <Pending error={frameError} reload={positions.reload} />}
      {areas && !frameError && !frames && (
        <p role="status" className="mt-2 text-xs">
          正在读取区域点位…
        </p>
      )}
    </div>
  );
}

export function PositionEditor({ areaId, ...props }: Omit<GridProps, "selectedArea"> & Actions & { areaId: string }) {
  const selectedArea = flattenAreas(props.root).find((node) => node.id === areaId);
  if (!selectedArea || !validPositions(props.root, selectedArea, props.devices)) {
    return <Pending error="区域或标注点无效，请重新读取" reload={props.positions.reload} />;
  }
  if (!props.asset)
    return (
      <div className="p-4">
        <StationGrid {...props} selectedArea={selectedArea} />
      </div>
    );
  return <DeviceEditor {...props} asset={props.asset} selectedArea={selectedArea} />;
}

function DeviceEditor({
  asset,
  devices,
  select,
  open,
  refresh,
  reportEdit,
  ...grid
}: GridProps & Actions & { asset: Asset }) {
  const { role, station } = useStation();
  const { busy, execute, failure } = useOperation();
  const initialX = asset.position ? asPercent(asset.position.x) : "";
  const initialY = asset.position ? asPercent(asset.position.y) : "";
  const [x, setX] = useState(initialX);
  const [y, setY] = useState(initialY);
  const [clearing, setClearing] = useState(false);
  const point = pointFromPercent(x, y, asset.position);
  const dirty =
    clearing ||
    (point ? point.x !== asset.position?.x || point.y !== asset.position?.y : x !== initialX || y !== initialY);
  const operator = role === "operator" && asset.stationId === station.id;
  const disabled = busy || Boolean(failure?.conflict);
  const editable = operator && !asset.locked && !disabled && !clearing;

  useLayoutEffect(() => {
    if (!dirty && !busy) return;
    const notice = busy ? "正在保存位置，请稍候。" : "位置标注尚未保存，请先保存或撤销。";
    reportEdit(notice);
    // 页头选择器直接更新工作台，没有切站前回调。仅在编辑期间拦住该按钮的打开和键盘选项匹配。
    const trigger = document.querySelector('header button[aria-label="切换站点"]');
    const controller = new AbortController();
    function guard(event: Event) {
      if (event instanceof KeyboardEvent) {
        const typing = event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey;
        if (!typing && ![" ", "Enter", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      }
      event.preventDefault();
      event.stopPropagation();
      toast.warning(notice, { id: "position-edit" });
    }
    for (const event of ["pointerdown", "click", "keydown"]) {
      trigger?.addEventListener(event, guard, { signal: controller.signal });
    }
    return () => {
      controller.abort();
      reportEdit();
    };
  }, [dirty, busy, reportEdit]);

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
        <Button size="sm" variant="ghost" disabled={busy || dirty} onClick={() => open(asset.id)}>
          台账详情
        </Button>
      </div>
      <div className="grid gap-4 @3xl:grid-cols-[minmax(0,1fr)_15rem]">
        <StationGrid
          asset={asset}
          devices={devices}
          select={select}
          {...grid}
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
                    onChange={(e) => {
                      grid.update({ markers: true });
                      setX(e.target.value);
                    }}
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
                    onChange={(e) => {
                      grid.update({ markers: true });
                      setY(e.target.value);
                    }}
                  />
                </label>
              </div>
              {!dirty && (
                <p className="text-muted-foreground text-xs">
                  {grid.display.markers ? "点击网格空白处或填写百分比可预览标注。" : "填写百分比会重新显示标记。"}
                </p>
              )}
              {dirty && !clearing && !point && (
                <p role="alert" className="text-destructive text-xs">
                  请输入 0 至 100 的两个数，最多 6 位小数。
                </p>
              )}
              {dirty && point && !clearing && (
                <p role="status" className="text-xs text-(--series-primary)">
                  预览尚未保存，请先保存或撤销再切换站点、页签或筛选。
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
          <Failure failure={failure} onRefresh={dirty ? undefined : refresh} />
        </div>
      </div>
    </section>
  );
}
