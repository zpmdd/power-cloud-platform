import { cn } from "cn";
import { MapPin } from "lucide-react";

import { type Area, type Asset, asPercent, flattenAreas, type Point } from "./assets";
import { sketchArea } from "./map-sketch";

type Bounds = { left: number; top: number; right: number; bottom: number };
type Frame = { area: Area; bounds?: Bounds; count: number; color: string; polygon?: string };

const margin = 0.08;
const colors = ["text-(--series-secondary)", "text-violet-700 dark:text-violet-300", "text-(--series-muted)"];

function outline(points: Point[], children: Frame[]): Bounds | undefined {
  const bounds = children.flatMap((child) => (child.bounds ? [child.bounds] : []));
  if (!points.length && !bounds.length) return;
  // The padding is only a visual gutter in the relative grid. Each parent encloses its child frames.
  const x = points.map(({ x }) => x);
  const y = points.map(({ y }) => y);
  return {
    left: Math.max(0, Math.min(...x, ...bounds.map((b) => b.left)) - margin),
    top: Math.max(0, Math.min(...y, ...bounds.map((b) => b.top)) - margin),
    right: Math.min(1, Math.max(...x, ...bounds.map((b) => b.right)) + margin),
    bottom: Math.min(1, Math.max(...y, ...bounds.map((b) => b.bottom)) + margin),
  };
}

export function validPositions(root: Area, selected: Area, devices: (Asset | null)[]) {
  const branch = new Map(flattenAreas(selected).map((area) => [area.id, area]));
  return (
    Array.isArray(devices) &&
    new Set(devices.map((item) => item?.id)).size === devices.length &&
    devices.every((item) => {
      if (!item?.id || !Number.isSafeInteger(item.version) || item.version < 1 || typeof item.locked !== "boolean")
        return false;
      const area = branch.get(item.areaId);
      if (item.stationId !== root.id || !area || (area.deviceIds && !area.deviceIds.includes(item.id))) return false;
      const point = item.position;
      if (!point) return point === null && item.marked === false && !item.locked;
      return item.marked === true && [point.x, point.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1);
    })
  );
}

export function buildAreaFrames(root: Area, selected: Area, saved: Asset[], devices: Asset[], illustrated = false) {
  if (saved.length !== selected.deviceCount || !validPositions(root, selected, saved)) return;
  const byId = new Map(saved.map((device) => [device.id, device]));
  if (
    devices.some((item) => {
      const record = byId.get(item.id);
      return (
        !record ||
        record.stationId !== item.stationId ||
        record.areaId !== item.areaId ||
        record.version !== item.version ||
        record.marked !== item.marked ||
        record.locked !== item.locked ||
        record.position?.x !== item.position?.x ||
        record.position?.y !== item.position?.y
      );
    })
  ) {
    return;
  }

  const frames: Frame[] = [];
  function visit(area: Area, color: string): Frame {
    const points = saved.flatMap((item) => (item.areaId === area.id && item.position ? [item.position] : []));
    const frame: Frame = { area, count: points.length, color };
    if (area !== root) frames.push(frame);
    const children = area.children.map((child, index) =>
      visit(child, area === root ? colors[index % colors.length] : color),
    );
    for (const child of children) frame.count += child.count;
    frame.bounds = outline(points, children);
    if (illustrated) Object.assign(frame, sketchArea(root.id, area));
    return frame;
  }
  visit(selected, "text-(--series-primary)");
  return frames;
}

// 预设多边形只取本站区域，不推算设备范围或标注台数。
export function areaOutlines(root: Area) {
  return flattenAreas(root).flatMap((area) => {
    const shape = sketchArea(root.id, area);
    return shape ? [{ area, ...shape }] : [];
  });
}

export function AreaFrames({
  frames,
  focus,
  size,
  points,
}: {
  frames: Omit<Frame, "count">[];
  focus: string;
  size: { width: number; height: number };
  points: Point[];
}) {
  // Prefer the legend over drawing a label across another name or a marker on a small grid.
  const labels: Point[] = [];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {frames.map(({ area, bounds, color, polygon }) => {
        if (!bounds || (focus && focus !== area.id)) return null;
        const { left, top, right, bottom } = bounds;
        const parent = area.children.length > 0;
        const x = Math.max(36, Math.min(((left + right) * size.width) / 2, size.width - 36));
        const edges = [top * size.height - 9, bottom * size.height + 9];
        const y = (parent ? edges.reverse() : edges).find(
          (line) =>
            !labels.some((p) => Math.abs(p.x - x) < 76 && Math.abs(p.y - line) < 18) &&
            !points.some((p) => Math.abs(p.x * size.width - x) < 54 && Math.abs(p.y * size.height - line) < 24),
        );
        if (y !== undefined) labels.push({ x, y });
        if (polygon)
          return (
            <div key={area.id} className={color}>
              <svg aria-hidden className="absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                <polygon
                  points={polygon}
                  stroke="currentColor"
                  fill="currentColor"
                  fillOpacity={focus ? 0.16 : 0.06}
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={focus ? 3 : 1.75}
                  strokeDasharray={parent ? "6 3" : undefined}
                />
              </svg>
              {size.width > 0 && y !== undefined && (
                <span
                  className="bg-card/95 absolute inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-0.5 rounded-sm px-1 font-semibold shadow-xs"
                  style={{ left: x, top: y }}
                >
                  <MapPin className="size-3 fill-emerald-500 text-emerald-800 dark:text-emerald-100" />
                  {area.name}
                </span>
              )}
            </div>
          );
        return (
          <div
            key={area.id}
            className={cn(
              "absolute rounded-md border border-current bg-current/5",
              color,
              parent && "border-dashed",
              focus && "border-2 bg-current/10",
            )}
            style={{
              left: `${asPercent(left)}%`,
              top: `${asPercent(top)}%`,
              width: `${asPercent(right - left)}%`,
              height: `${asPercent(bottom - top)}%`,
            }}
          >
            {size.width > 0 && y !== undefined && (
              <span
                className="bg-card absolute w-max max-w-[72px] -translate-x-1/2 -translate-y-1/2 truncate rounded px-1 text-[0.6875rem] font-medium"
                style={{ left: x - left * size.width, top: y - top * size.height }}
              >
                {area.name}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function AreaKey({ frames, focus, change }: { frames: Frame[]; focus: string; change: (id: string) => void }) {
  const fixed = frames.some((entry) => entry.polygon);
  return (
    <div className="mt-3 space-y-2 border-t pt-2 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        {frames.map(({ area, count, color, bounds }) => (
          <button
            key={area.id}
            type="button"
            disabled={!bounds}
            aria-pressed={focus === area.id}
            onClick={() => change(focus === area.id ? "" : area.id)}
            className="enabled:hover:bg-muted aria-pressed:bg-muted aria-pressed:border-foreground/30 flex max-w-full items-center gap-1 rounded border border-transparent px-1.5 py-1 disabled:cursor-default"
          >
            <span
              aria-hidden
              className={cn(
                "size-3 shrink-0 rounded-sm border-2 border-current",
                area.children.length > 0 && "border-dashed",
                color,
                !bounds && "opacity-35",
              )}
            />
            <span className="truncate">{area.name}</span>
            <span className="text-muted-foreground shrink-0">{count ? `${count} 台` : "无已标注点"}</span>
          </button>
        ))}
      </div>
      <p className="text-muted-foreground leading-relaxed">
        {frames.length === 0 && "当前区域没有下级区域。"}
        点区域名定位，再点恢复全图。标注台数包含下级。
        {fixed
          ? "多边形为本地虚构区域示意，绿色图钉标出区域名称。调整设备位置不改变区域归属或轮廓。"
          : `示意框按已保存的点位和下级框向外留出网格宽高的${asPercent(margin)}%，到图边为止。无标注不画框。筛选设备或预览位置不改变示意范围。`}
      </p>
    </div>
  );
}
