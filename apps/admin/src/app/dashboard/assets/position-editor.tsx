import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";

import { cn } from "cn";
import {
  Crosshair,
  Layers,
  LocateFixed,
  LockKeyhole,
  LockKeyholeOpen,
  MapPin,
  MapPinned,
  PencilLine,
  RotateCcw,
  Save,
  Scan,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { ApiError } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { useLocalMap, useMapPan } from "../work/local-map";
import { stationMap, useStationMap } from "../work/station-map";
import { AreaFrames, AreaKey, type areaOutlines, buildAreaFrames, validPositions } from "./area-frames";
import { devicePageSize } from "./asset-device-page";
import {
  boundaryRelation,
  type Control,
  frameView,
  markerGroups,
  pickedPoint,
  siteFrame,
  stationOutline,
} from "./asset-map";
import { type Probe, ReferenceKey, ReferenceLayer } from "./asset-map-layer";
import { RunState } from "./asset-tables";
import {
  type Area,
  type Asset,
  asPercent,
  flattenAreas,
  type Point,
  type PositionChange,
  pointFromPercent,
  pointLabel,
  positionDraft,
  positionLabel,
  savePosition,
} from "./assets";
import { focusDevicePicker, MapDevicePicker } from "./map-device-picker";
import { focusMapDevice, MapGroup } from "./map-groups";
import { SketchBackground } from "./map-sketch";
import { PositionHistory } from "./position-history";

const mapTool =
  "size-[32px] p-0 [&_svg]:size-[16px] aria-pressed:bg-(--row-selected) aria-pressed:text-primary aria-pressed:border-primary";

export const initialDisplay = { zoom: 100, markers: true, areas: true, boundary: true, controls: true };
type Display = typeof initialDisplay;

// 解码和视口跟随选站，手选图与标注草稿仍随设备编辑器卸载。
export function useAssetMap(stationId?: string) {
  const map = stationMap(stationId);
  const decoded = useStationMap(stationId);
  const [drawn, setDrawn] = useState<typeof map>();
  const center = useRef<{ areaId: string; mode: string; zoom: number; point: Point } | null>(null);
  useLayoutEffect(() => {
    if (!map) {
      center.current = null;
      setDrawn(undefined);
    }
  }, [map]);
  return map && { map, image: decoded?.url, center, drawn, setDrawn };
}

type GridProps = {
  siteLayer?: ReturnType<typeof useAssetMap>;
  illustrated?: boolean;
  mode: "map" | "positions";
  asset?: Asset;
  devices: Asset[];
  select: (id: string) => void;
  display: Display;
  update: (patch: Partial<Display>) => void;
  selectedArea: Area;
  root: Area;
  frames: ReturnType<typeof buildAreaFrames>;
};
type Actions = {
  open: (id: string) => void;
  switchMap: (id: string) => void;
  refresh: () => void;
  reportEdit: (notice?: string) => void;
};

function centerGrid(frame: HTMLDivElement | null, plane: HTMLDivElement | null, zoom: number, point?: Point | null) {
  if (!frame || !plane) return;
  frame.scrollLeft =
    zoom === 100 ? 0 : plane.offsetLeft + (point?.x ?? 0.5) * plane.clientWidth - frame.clientWidth / 2;
  frame.scrollTop =
    zoom === 100 ? 0 : plane.offsetTop + (point?.y ?? 0.5) * plane.clientHeight - frame.clientHeight / 2;
}

type DeviceGrid = GridProps & {
  preview?: Point | null;
  disabled?: boolean;
  place?: (point: Point) => void;
  editor?: { focus?: () => void; save?: () => void; saving: boolean };
  clear?: { checked: boolean; choose?: (checked: boolean) => void; preview?: () => void };
};

type StationPlan = Pick<GridProps, "mode" | "display" | "update" | "siteLayer"> & {
  stationId: string;
  outlines?: ReturnType<typeof areaOutlines>;
};

export function StationGrid(props: StationPlan | DeviceGrid) {
  const {
    mode,
    display: { zoom, markers: visible, areas, boundary, controls },
    update,
  } = props;
  const plan = "stationId" in props;
  const stationId = plan ? props.stationId : props.root.id;
  const {
    asset,
    devices,
    select,
    preview = asset?.position ?? null,
    disabled = false,
    place,
    editor,
    clear,
    root,
    selectedArea,
    frames,
  }: Partial<DeviceGrid> = plan ? {} : props;
  const outlines = plan ? props.outlines : frames;
  const illustrated = plan || props.illustrated;
  const [isolated, isolate] = useState("");
  const [probe, setProbe] = useState<Probe | undefined>(undefined);
  const points = stationOutline(stationId);
  const reading = mode === "map";
  const moving = preview && (asset?.position?.x !== preview.x || asset?.position?.y !== preview.y);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const viewport = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const focus = useRef<Point | null>(null);
  const { url, picker } = useLocalMap();
  const layer = !url && props.siteLayer?.map.stationId === stationId ? props.siteLayer : undefined;
  const frame = layer && siteFrame(layer.map, zoom);
  // 核齐的空目录也有 frames。首次提交点位层后才铺底图，同站换设备沿用已绘制的图版。
  const verified = frames && layer?.map;
  const setDrawn = layer?.setDrawn;
  useEffect(() => {
    setDrawn?.(verified);
  }, [setDrawn, verified]);
  const background = url || (layer && verified && layer.drawn === verified ? layer.image : undefined);
  const layerTitle = background ? "站内三维示意" : "站内网格示意";
  const center = layer?.center;
  const areaId = selectedArea?.id ?? stationId;
  const canPan = (illustrated === true || Boolean(url)) && zoom > 100;
  const { dragged, events } = useMapPan(viewport, canPan);
  const sketch = frames?.some((frame) => frame.polygon);
  function selectPin(id: string) {
    const panel = grid.current?.closest('[role="tabpanel"]');
    select?.(id);
    if (panel) requestAnimationFrame(() => focusMapDevice(panel, id));
  }
  function resize(next: number, point = probe ?? preview) {
    if (zoom === next) centerGrid(viewport.current, grid.current, zoom, point);
    else {
      focus.current = point;
      update({ zoom: next });
    }
  }
  function locate(point: Control) {
    setProbe(point);
    resize(Math.max(zoom, 200), point);
  }
  function locateDevice() {
    setProbe(undefined);
    update({ markers: true });
    if (preview) resize(Math.max(zoom, 200), preview);
  }
  const reference = { points, boundary, controls, probe, locate };
  function focusArea(id: string) {
    const bounds = frames?.find((row) => row.area.id === id)?.bounds;
    isolate(id);
    setProbe(undefined);
    if (!bounds) return resize(100);
    const view = frameView(bounds);
    resize(view.zoom, view.point);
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
    const box = viewport.current;
    const plane = grid.current;
    if (!box || !plane) return;
    const last = center?.current;
    const resume = last?.zoom === zoom && last.areaId === areaId && last.mode === mode ? last.point : undefined;
    centerGrid(box, plane, zoom, focus.current ?? resume ?? asset?.position);
    focus.current = null;
    return () => {
      if (!center || !plane.clientWidth || !plane.clientHeight) return;
      center.current = {
        areaId,
        mode,
        zoom,
        point: {
          x: (box.scrollLeft + box.clientWidth / 2 - plane.offsetLeft) / plane.clientWidth,
          y: (box.scrollTop + box.clientHeight / 2 - plane.offsetTop) / plane.clientHeight,
        },
      };
    };
  }, [zoom, asset?.position, center, areaId, mode]);

  const markers = (visible && devices ? devices : []).flatMap((item) => {
    const point = item.id === asset?.id ? preview : item.position;
    if (!point) return [];
    // 百分比显示会舍入，同址只认当前图层中两轴都相等的点。
    const control = controls ? points?.find((p) => p.x === point.x && p.y === point.y)?.label : undefined;
    return [{ item, point, control }];
  });
  const groups = markerGroups(markers, size);
  const pins = groups ? markers.filter(({ item }) => item.id === asset?.id) : markers;
  const anchors = [...pins.map(({ point }) => point), ...(controls && points ? points : [])];
  const overlaps = groups
    ? []
    : markers.filter(
        ({ item, point, control }) =>
          control ||
          (size.width &&
            markers.some(
              (other) =>
                other.item.id !== item.id &&
                Math.hypot((point.x - other.point.x) * size.width, (point.y - other.point.y) * size.height) < 30,
            )),
      );

  const editHint = place && visible ? "点击网格预览位置，按回车预览中心点" : "站内位置示意图，放大后可拖动查看";
  function pick(event: MouseEvent<HTMLButtonElement>) {
    if (dragged.current && event.detail !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const { clientX, clientY } = event;
    // 拖动画布会捕获指针，松手时仍须位于站域内。
    if (
      frame &&
      event.detail !== 0 &&
      (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom)
    )
      return;
    const point = event.detail === 0 ? { x: 0.5, y: 0.5 } : pickedPoint(rect, clientX, clientY);
    if (!point) return;
    if (reading) setProbe(point);
    else {
      setProbe(undefined);
      place?.(point);
    }
  }
  return (
    <div className="bg-muted/20 min-w-0 rounded-lg border p-3">
      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-(length:--work-body)">
        <span className="text-foreground flex min-w-0 flex-wrap items-center gap-1.5 font-medium wrap-anywhere">
          <MapPin className="size-4" />
          {layer ? layerTitle : "站内示意图"} · {stationId} ·{" "}
          {!selectedArea || selectedArea === root ? "全站" : selectedArea.name}
          {layer && <span className="text-muted-foreground font-normal">（相对位置，无地理配准）</span>}
        </span>
        {!reading && editor && asset && (
          <span id="asset-position-current" className="min-w-0 wrap-anywhere">
            当前设备　{asset.name} · {asset.id} · V{asset.version}
            {moving && preview && <span className="text-(--series-primary)"> · 预览 {pointLabel(preview)}</span>}
          </span>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-[6px]">
          {points && (
            <>
              <Button
                variant="outline"
                size="icon-sm"
                className={mapTool}
                aria-label={boundary ? "隐藏边界" : "显示边界"}
                title={boundary ? "隐藏边界" : "显示边界"}
                aria-pressed={boundary}
                onClick={() => update({ boundary: !boundary })}
              >
                <Scan />
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                className={mapTool}
                aria-label={controls ? "隐藏控制点" : "显示控制点"}
                title={controls ? "隐藏控制点" : "显示控制点"}
                aria-pressed={controls}
                onClick={() => {
                  if (probe?.label) setProbe(undefined);
                  update({ controls: !controls });
                }}
              >
                <Crosshair />
              </Button>
            </>
          )}
          <Button
            variant="outline"
            size="icon-sm"
            className={mapTool}
            aria-label={areas ? "隐藏区域" : "显示区域"}
            title={areas ? "隐藏区域" : "显示区域"}
            disabled={plan && !outlines?.length}
            aria-pressed={areas}
            onClick={() => update({ areas: !areas })}
          >
            <Layers />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            className={mapTool}
            aria-label={visible ? "隐藏设备" : "显示设备"}
            title={visible ? "隐藏设备" : "显示设备"}
            disabled={plan}
            aria-pressed={visible}
            onClick={() => update({ markers: !visible })}
          >
            <MapPinned />
          </Button>
          <Button size="sm" variant="outline" disabled={!preview} onClick={locateDevice}>
            <LocateFixed />
            {moving ? "定位预览" : "定位设备"}
          </Button>
          {!reading && editor && asset && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={`编辑标注 ${asset.name} · ${asset.id}`}
              aria-controls={editor.focus ? "asset-position-x" : undefined}
              disabled={!editor.focus}
              onClick={() => {
                locateDevice();
                editor.focus?.();
              }}
            >
              <PencilLine />
              编辑标注
            </Button>
          )}
          {!reading && clear && asset && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {clear.choose && (
                <label className="flex min-w-0 items-center gap-1">
                  <input
                    type="checkbox"
                    checked={clear.checked}
                    onChange={(event) => clear.choose?.(event.target.checked)}
                  />
                  <span className="wrap-anywhere">选中 {asset.id} 的标注</span>
                </label>
              )}
              <Button
                variant="outline"
                size="sm"
                aria-label={`清除图面标注 ${asset.id}`}
                disabled={!clear.preview}
                onClick={clear.preview}
              >
                <Trash2 />
                清除标注
              </Button>
            </div>
          )}
          {!reading && editor && asset && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={`保存标注 ${asset.name} · ${asset.id}`}
              disabled={!editor.save}
              onClick={editor.save}
            >
              <Save />
              {editor.saving ? "正在保存…" : "保存标注"}
            </Button>
          )}
          <div className="flex items-center gap-[6px]">
            <Button
              variant="outline"
              size="icon-sm"
              className={mapTool}
              disabled={zoom <= 100}
              onClick={() => resize(zoom - 50)}
              aria-label="缩小示意图"
              title="缩小示意图"
            >
              <ZoomOut />
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-[32px] min-w-14 px-2 tabular-nums"
              title="恢复原始比例"
              aria-label={`当前缩放 ${zoom}%，恢复原始比例`}
              onClick={() => resize(100)}
            >
              {zoom}%
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              className={mapTool}
              disabled={zoom >= 300}
              onClick={() => resize(zoom + 50)}
              aria-label="放大示意图"
              title="放大示意图"
            >
              <ZoomIn />
            </Button>
          </div>
        </div>
      </div>
      {!plan && (
        <div className="text-muted-foreground mt-2">
          {picker}
          {url && <p className="mt-1 text-(length:--work-note)">底图仅供相对定位，切换设备或范围后失效。</p>}
        </div>
      )}
      <div
        ref={viewport}
        className={cn(
          "relative h-[clamp(16rem,54cqi,28rem)] overflow-auto overscroll-contain pt-7 pr-7 pb-12 pl-14",
          frame && "[container-type:size] flex",
        )}
      >
        <div
          ref={grid}
          className={cn(
            "bg-card text-muted-foreground ring-border relative text-[0.6875rem] tabular-nums ring-1",
            frame && "m-auto flex-none",
          )}
          style={{
            width: frame?.width ?? `${zoom}%`,
            height: frame?.height ?? `${zoom}%`,
            backgroundImage: `linear-gradient(to right, var(--border) 1px, transparent 1px), linear-gradient(to bottom, var(--border) 1px, transparent 1px)${background ? `, url("${background}")` : ""}`,
            backgroundSize: `10% 10%, 10% 10%, ${frame?.imageSize ?? "100% 100%"}`,
            backgroundPosition: frame && `0 0, 0 0, ${frame.imagePosition}`,
          }}
        >
          {!background && sketch && <SketchBackground />}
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
          {areas && outlines && (
            <AreaFrames
              frames={outlines}
              focus={isolated}
              size={size}
              points={groups ? [...groups, ...anchors] : anchors}
            />
          )}
          {(reading || (place && visible) || canPan) && (
            <button
              type="button"
              aria-label={reading ? "点击网格读取相对位置，按回车读取中心点" : editHint}
              onClick={reading || (place && visible) ? pick : undefined}
              {...events}
              className={cn(
                "focus-visible:ring-ring absolute inset-0 size-full focus-visible:ring-2",
                canPan ? "cursor-grab! touch-none select-none active:cursor-grabbing!" : "cursor-crosshair!",
              )}
            />
          )}
          {groups?.map((group, index) => (
            <MapGroup
              key={group.key}
              group={group}
              index={index + 1}
              anchors={anchors}
              size={size}
              selected={asset?.id}
              disabled={disabled}
              locate={({ item, point }) => {
                setProbe(undefined);
                select?.(item.id);
                resize(Math.max(zoom, 200), point);
              }}
            />
          ))}
          <ReferenceLayer {...reference} />
          {visible && moving && asset?.position && (
            <span
              aria-hidden
              className="pointer-events-none absolute size-8 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed border-(--series-primary)"
              style={{ left: `${asPercent(asset.position.x)}%`, top: `${asPercent(asset.position.y)}%` }}
            />
          )}
          {visible &&
            pins.map(({ item: device, point, control }) => {
              const selected = device.id === asset?.id;
              const code = device.id.replace(`${device.stationId}-`, "");
              const title =
                `${device.name} · ${device.id} · ${device.areaName}${device.locked ? " · 已锁定" : ""}` +
                (control ? ` · 与控制点 ${control} 同址` : "");
              return (
                <button
                  key={device.id}
                  type="button"
                  title={title}
                  aria-label={title}
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => selectPin(device.id)}
                  className={cn(
                    "bg-card absolute grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-current text-xs font-semibold shadow-sm hover:z-20 focus-visible:z-20",
                    "scroll-m-1 [html[data-navbar-style=sticky]_&]:scroll-mt-28",
                    code.length > 3 && "w-auto min-w-7 px-1",
                    device.status === "warning" ? "text-amber-800 dark:text-amber-300" : "text-(--series-secondary)",
                    selected &&
                      "z-10 border-(--series-primary) bg-(--series-primary) text-white ring-4 ring-(--series-primary)/20 dark:text-black",
                  )}
                  data-device-id={device.id}
                  data-position-version={selected && moving ? undefined : device.version}
                  style={{ left: `${asPercent(point.x)}%`, top: `${asPercent(point.y)}%` }}
                >
                  {code}
                  {illustrated && (selected || (zoom >= 150 && !overlaps.some((other) => other.item === device))) && (
                    <span
                      aria-hidden
                      className={cn(
                        "bg-card/95 text-foreground pointer-events-none absolute top-full mt-1 max-w-32 truncate rounded-sm px-1.5 text-[0.6875rem] whitespace-nowrap shadow-sm",
                        selected && "bg-primary text-primary-foreground",
                      )}
                    >
                      {device.name}
                    </span>
                  )}
                  {(control || overlaps.some((other) => other.item === device)) && (
                    <span
                      aria-hidden
                      className={cn(
                        "bg-foreground text-background absolute rounded-full px-1 text-[0.625rem] leading-4",
                        control ? "bottom-full left-1/2 -translate-x-1/2" : "-top-2 -right-2",
                      )}
                    >
                      {control ?? "叠"}
                    </span>
                  )}
                </button>
              );
            })}
        </div>
      </div>
      {groups && devices && (
        <p className="mb-2 text-center leading-relaxed text-(length:--work-note)" role="status">
          {moving || (!preview && asset?.position)
            ? `预览 ${markers.length} 台，已保存 ${devices.filter((item) => item.position).length} 台`
            : `${markers.length} 台已标注设备`}
          {" · "}
          {groups.length} 组{preview && " · 含当前标记"}
          {disabled && " · 编辑期间不可切换"}
        </p>
      )}
      {visible && overlaps.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-(length:--work-note)">
          <span>重叠设备</span>
          {overlaps.map(({ item, point, control }) => (
            <Button
              key={item.id}
              disabled={disabled}
              size="xs"
              variant={asset?.id === item.id ? "default" : "outline"}
              aria-pressed={asset?.id === item.id}
              title={`${item.name} · X ${asPercent(point.x)}% · Y ${asPercent(point.y)}%`}
              onClick={() => selectPin(item.id)}
            >
              {item.id} · {control ? `与 ${control} 同址` : item.areaName}
              {item.locked && <LockKeyhole aria-label="已锁定" />}
            </Button>
          ))}
        </div>
      )}
      {visible && markers.length > 0 ? (
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-(length:--work-note)">
          {preview && (
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-(--series-primary)" />
              {moving ? "待保存预览" : "当前设备"}
              {moving && asset?.position && " · 虚线圈为原位"}
            </span>
          )}
          <RunState status="normal" />
          <RunState status="warning" />
          {!groups && <span className="text-muted-foreground">当前范围 {markers.length} 台</span>}
        </div>
      ) : (
        frames && (
          <p role="status" className="text-muted-foreground text-center text-(length:--work-note)">
            {visible ? "当前筛选范围内没有可显示的设备标记。" : "设备标记已隐藏。"}
          </p>
        )
      )}
      <ReferenceKey
        {...reference}
        clear={() => setProbe(undefined)}
        gridWidth={size.width}
        place={
          place &&
          ((point) => {
            update({ markers: true });
            place(point);
          })
        }
      />
      {areas && frames && <AreaKey frames={frames} focus={isolated} change={focusArea} />}
    </div>
  );
}

function relation(stationId: string, point: Point | null) {
  const points = stationOutline(stationId);
  return points && point ? ` · ${boundaryRelation(points, point)}` : "";
}

function DeviceBar({
  mode,
  asset,
  devices,
  select,
  open,
  switchMap,
  disabled = false,
  verified = true,
}: Pick<GridProps, "mode" | "devices" | "select"> &
  Pick<Actions, "open" | "switchMap"> & { asset: Asset; disabled?: boolean; verified?: boolean }) {
  const reading = mode === "map";
  const trigger = useRef<HTMLButtonElement>(null);
  function choose(id: string) {
    const panel = trigger.current?.closest('[role="tabpanel"]');
    select(id);
    if (panel) requestAnimationFrame(() => focusDevicePicker(panel, id));
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {devices.length > devicePageSize ? (
          <MapDevicePicker
            label={reading ? "选择地图设备" : "选择标注设备"}
            asset={asset}
            devices={devices}
            disabled={disabled}
            verified={verified}
            select={select}
          />
        ) : (
          <Select value={asset.id} onValueChange={choose} disabled={disabled}>
            <SelectTrigger
              ref={trigger}
              data-device-picker={asset.id}
              aria-label={reading ? "选择地图设备" : "选择标注设备"}
              className="max-w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" collisionPadding={8} className="max-w-[calc(100vw-2rem)]">
              {devices.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name} · {item.id}
                  {verified && !item.marked && " · 未标注"}
                  {verified && item.locked && " · 已锁定"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <RunState status={asset.status} />
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => switchMap(asset.id)}>
          {reading ? "查看位置标注" : "在业务地图查看"}
        </Button>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => open(asset.id)}>
          台账详情
        </Button>
        {verified && <PositionHistory asset={asset} disabled={disabled} />}
      </div>
      {reading && verified && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-(length:--work-note)">
          <p className="font-medium [overflow-wrap:anywhere] tabular-nums">
            {asset.id} · {asset.areaName} · 已保存 V{asset.version} · {positionLabel(asset)}
            {relation(asset.stationId, asset.position)}
            {asset.locked && " · 已锁定"}
          </p>
          <p className="text-muted-foreground">地图只读</p>
        </div>
      )}
    </>
  );
}

export function PositionEditor({
  areaId,
  positions,
  ...props
}: Omit<GridProps, "selectedArea" | "frames"> &
  Actions & {
    areaId: string;
    positions: { data?: Asset[]; error?: string; reload: () => void };
  }) {
  const selectedArea = flattenAreas(props.root).find((node) => node.id === areaId);
  if (!selectedArea || !validPositions(props.root, selectedArea, props.devices)) {
    return <Pending error="区域或标注点无效，请重新读取" reload={positions.reload} />;
  }
  // 设备清单与区域点位可能来自不同次读取。核对通过前只显示独立图层，不挂载位置编辑器。
  const frames =
    !positions.error && positions.data
      ? buildAreaFrames(props.root, selectedArea, positions.data, props.devices, props.illustrated)
      : undefined;
  const grid = { ...props, selectedArea, frames };
  if (frames && props.asset && props.mode === "positions") {
    return <DeviceEditor {...grid} asset={props.asset} />;
  }
  const error =
    positions.error ??
    (positions.data !== undefined && !frames
      ? "区域与已保存点位不一致，已暂停标注。请重试以刷新设备清单与区域点位。"
      : undefined);
  return (
    <div className="space-y-3 border-t p-4">
      {props.asset && <DeviceBar {...props} asset={props.asset} verified={!!frames} />}
      {!frames && <Pending error={error} reload={positions.reload} />}
      <StationGrid {...grid} asset={frames ? props.asset : undefined} devices={frames ? props.devices : []} />
    </div>
  );
}

export function ClearPositionPreview({ stationName, asset }: { stationName: string; asset: Asset }) {
  return (
    <div role="alert" className="bg-muted/40 space-y-1 rounded-lg border p-3 wrap-anywhere">
      <p className="text-destructive font-medium">清除图面标注预览</p>
      <p>
        电站　{stationName} · {asset.stationId}
      </p>
      <p>
        区域　{asset.areaName} · {asset.areaId}
      </p>
      <p>
        设备　{asset.name} · {asset.id}
      </p>
      <p className="tabular-nums">
        V{asset.version} · {positionLabel(asset)} → 未标注
      </p>
      <p className="text-muted-foreground leading-relaxed text-(length:--work-note)">
        仅清除当前标注，原位置保留在履历中。保留设备台账、归属、底图、区域、锁定状态、经纬度及投运资料。
      </p>
    </div>
  );
}

function DeviceEditor({
  asset,
  devices,
  select,
  open,
  switchMap,
  refresh,
  reportEdit,
  ...grid
}: GridProps & Actions & { asset: Asset }) {
  const { role, station } = useStation();
  const { busy, execute, failure } = useOperation();
  const xInput = useRef<HTMLInputElement>(null);
  const initial = positionDraft(asset.position);
  const [{ x, y, reference }, setDraft] = useState(initial);
  const [clearing, setClearing] = useState(false);
  const [reason, setReason] = useState("");
  const [clearTarget, setClearTarget] = useState<Asset | null>(null);
  const point = pointFromPercent(x, y, reference);
  const dirty =
    clearing ||
    (point ? point.x !== asset.position?.x || point.y !== asset.position?.y : x !== initial.x || y !== initial.y);
  const operator = role === "operator" && asset.stationId === station.id;
  const disabled = busy || Boolean(failure?.conflict);
  const area = asset.areaId === grid.root.id ? grid.root : grid.frames?.find((f) => f.area.id === asset.areaId)?.area;
  const current =
    operator &&
    !asset.locked &&
    devices.includes(asset) &&
    [station.name, asset.id, asset.name, asset.areaId, asset.areaName].every(
      (v) => typeof v === "string" && v.trim(),
    ) &&
    area?.name === asset.areaName &&
    grid.root.id === station.id;
  const editable = current && !disabled && !clearing;
  const saving = busy && dirty && !clearing;
  const saveDraft = editable && dirty && point ? () => write(point, "位置已保存") : undefined;
  // 首台可能只是默认展示，清除前须明确勾选当前图面的这一台。
  const identifiable = current && asset.marked && !!asset.position;
  const canChoose = identifiable && grid.display.markers && !dirty && !disabled;
  const previewClear = canChoose && clearTarget === asset ? () => setClearing(true) : undefined;

  useLayoutEffect(() => {
    if (!dirty && !busy) return;
    const notice = busy ? "正在保存位置，请稍候。" : "位置标注尚未保存，请先保存或撤销。";
    reportEdit(notice);
    return () => reportEdit();
  }, [dirty, busy, reportEdit]);

  // 切换设备会重建编辑器。冲突草稿撤销后，或无草稿的锁定操作冲突时，先让旧清单失效。
  useLayoutEffect(() => {
    if (!failure?.conflict || dirty || busy) return;
    toast.warning(`${asset.id} · ${failure.message}`, { description: "正在重新读取位置和锁定状态。" });
    refresh();
  }, [asset.id, busy, dirty, failure, refresh]);

  function place(next: Point) {
    setDraft(positionDraft(next));
  }

  function focusPosition() {
    xInput.current?.focus({ preventScroll: true });
    xInput.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function write(change: PositionChange, message: string) {
    if (!operator || disabled) return;
    void execute(
      async (signal) => {
        try {
          return await savePosition(role, asset, change, signal);
        } catch (error) {
          if (!("x" in change) || change.x === null || signal.aborted) throw error;
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) throw error;
          throw new ApiError("保存结果尚未核清，请勿重复提交。撤销预览并重读后查看标注履历。", 409);
        }
      },
      (saved) => {
        toast.success(`${saved.name} · ${message}`, { description: `${positionLabel(saved)} · V${saved.version}` });
        refresh();
      },
    );
  }

  return (
    <section className="space-y-3 border-t p-4">
      <DeviceBar
        mode={grid.mode}
        asset={asset}
        devices={devices}
        select={select}
        open={open}
        switchMap={switchMap}
        disabled={busy || dirty}
      />
      <div className="grid min-w-0 grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,1fr)_15rem]">
        <StationGrid
          asset={asset}
          devices={devices}
          select={select}
          {...grid}
          disabled={busy || dirty}
          preview={clearing ? null : (point ?? asset.position)}
          place={editable ? place : undefined}
          editor={operator ? { focus: editable ? focusPosition : undefined, save: saveDraft, saving } : undefined}
          clear={
            operator
              ? {
                  checked: clearTarget === asset,
                  choose: canChoose ? (checked) => setClearTarget(checked ? asset : null) : undefined,
                  preview: previewClear,
                }
              : undefined
          }
        />
        <div className="min-w-0 space-y-3 text-(length:--work-body)">
          <h3 className="panel-title">位置标注 · {asset.areaName}</h3>
          <div className="space-y-1">
            <p className="text-muted-foreground wrap-anywhere">
              {!operator && `${asset.name} · ${asset.id} · V${asset.version} · `}
              当前位置{!operator && asset.locked && " · 已锁定"}
            </p>
            <p className="font-medium tabular-nums">
              {positionLabel(asset)}
              {relation(asset.stationId, asset.position)}
            </p>
          </div>
          {operator && dirty && !clearing && <p>仅保存相对位置，区域归属不变。</p>}
          {operator && asset.locked && <p>位置已锁定，无法移动或清除。</p>}
          {operator && !asset.locked && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label htmlFor="asset-position-x" className="min-w-0 space-y-1">
                  X 向右（%）
                  <Input
                    ref={xInput}
                    id="asset-position-x"
                    aria-describedby="asset-position-current"
                    inputMode="decimal"
                    value={x}
                    disabled={!editable}
                    placeholder="0–100"
                    maxLength={16}
                    className="scroll-mt-28 tabular-nums"
                    onChange={(e) => {
                      grid.update({ markers: true });
                      const x = e.target.value;
                      setDraft((draft) => ({ ...draft, x }));
                    }}
                  />
                </label>
                <label htmlFor="asset-position-y" className="min-w-0 space-y-1">
                  Y 向下（%）
                  <Input
                    id="asset-position-y"
                    aria-describedby="asset-position-current"
                    inputMode="decimal"
                    value={y}
                    disabled={!editable}
                    placeholder="0–100"
                    maxLength={16}
                    className="tabular-nums"
                    onChange={(e) => {
                      grid.update({ markers: true });
                      const y = e.target.value;
                      setDraft((draft) => ({ ...draft, y }));
                    }}
                  />
                </label>
              </div>
              {!dirty && !grid.display.markers && <p className="text-muted-foreground">输入坐标后将显示标记。</p>}
              {dirty && !clearing && !point && (
                <p role="alert" className="text-destructive text-(length:--work-note)">
                  请输入 0 至 100 的两个数，最多 6 位小数。
                </p>
              )}
              {dirty && failure?.conflict && (
                <p role="status" className="text-(length:--work-note)">
                  {clearing
                    ? "请勿重复提交。撤销预览后会重读位置，请核对履历。"
                    : "预览已保留，撤销后重读位置和锁定状态。"}
                </p>
              )}
              {dirty && !failure?.conflict && point && !clearing && (
                <p role="status" className="text-(--series-primary) text-(length:--work-note)">
                  预览未保存{relation(asset.stationId, point)}。保存或撤销后可切站、切页和筛选。
                </p>
              )}
              {clearing && (
                <>
                  <ClearPositionPreview stationName={station.name} asset={asset} />
                  <label htmlFor="asset-clear-reason" className="block space-y-1">
                    清除原因（选填，最多 200 字）
                    <Input
                      id="asset-clear-reason"
                      value={reason}
                      maxLength={200}
                      disabled={disabled}
                      onChange={(event) => setReason(event.target.value)}
                    />
                  </label>
                </>
              )}
              <div className="flex flex-wrap gap-2">
                {clearing ? (
                  <Button
                    variant="destructive"
                    disabled={disabled || !identifiable || clearTarget !== asset}
                    onClick={() => write({ x: null, y: null, reason: reason.trim() || undefined }, "已清除标注")}
                  >
                    {busy ? "正在核对…" : "确认清除"}
                  </Button>
                ) : (
                  <Button type="button" disabled={!saveDraft} onClick={saveDraft}>
                    {saving ? "正在保存…" : "保存位置"}
                  </Button>
                )}
                {dirty && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setDraft(initial);
                      setClearing(false);
                      setReason("");
                      setClearTarget(null);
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
                  disabled={!previewClear}
                  onClick={previewClear}
                >
                  清除标注
                </Button>
              )}
              {!asset.locked && !previewClear && (
                <p className="text-muted-foreground text-(length:--work-note)">
                  {!identifiable && "请刷新核对设备和区域。"}
                  {identifiable &&
                    (grid.display.markers ? "清除前请在图面工具栏勾选当前标注。" : "清除前请先显示设备。")}
                </p>
              )}
            </div>
          )}
          <Failure failure={failure} />
        </div>
      </div>
    </section>
  );
}
