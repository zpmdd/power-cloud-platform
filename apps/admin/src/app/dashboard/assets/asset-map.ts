import type { StationMap } from "../work/station-map";
import type { Asset, Point } from "./assets";

export type Control = Point & { label: string };

// 本机虚构图层。按顺序给出相对于整张图宽、高的百分比，末点接回首点。
// 只按授权站号查找，设备、区域和筛选条件都不参与构造。
function controls(points: [number, number][]): readonly Control[] {
  return points.map(([x, y], i) => ({ label: `P${i + 1}`, x: x / 100, y: y / 100 }));
}

const outlines = new Map([
  [
    "S1",
    controls([
      [5, 10],
      [80, 10],
      [95, 25],
      [95, 90],
      [20, 90],
      [5, 75],
    ]),
  ],
  [
    "S2",
    controls([
      [10, 20],
      [25, 5],
      [90, 5],
      [90, 65],
      [60, 95],
      [10, 95],
    ]),
  ],
]);

export function stationOutline(stationId: string) {
  return outlines.get(stationId);
}

// 以视口内容区等比容纳站内矩形，留白在网格外。背景百分比定位按网格与全图的尺寸差计算。
export function siteFrame({ site, width, height }: StationMap, zoom: number) {
  const ratio = site.width / site.height;
  return {
    width: `min(${zoom}cqw, ${zoom * ratio}cqh)`,
    height: `min(${zoom / ratio}cqw, ${zoom}cqh)`,
    imageSize: `${(100 * width) / site.width}% ${(100 * height) / site.height}%`,
    imagePosition: `${(100 * site.x) / (width - site.width)}% ${(100 * site.y) / (height - site.height)}%`,
  };
}

export function boundaryRelation(points: readonly Control[], { x, y }: Point) {
  let inside = false;
  const tolerance = 1e-12;
  for (const [index, a] of points.entries()) {
    const b = points[(index + 1) % points.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const cross = (x - a.x) * dy - (y - a.y) * dx;
    if (
      Math.abs(cross) <= tolerance &&
      x >= Math.min(a.x, b.x) - tolerance &&
      x <= Math.max(a.x, b.x) + tolerance &&
      y >= Math.min(a.y, b.y) - tolerance &&
      y <= Math.max(a.y, b.y) + tolerance
    )
      return "边界上";
    // 水平射线只计入边的一端，避免经过顶点时重复计数。
    if (y < Math.min(a.y, b.y) || y >= Math.max(a.y, b.y)) continue;
    if (x < a.x + ((y - a.y) * dx) / dy) inside = !inside;
  }
  return inside ? "界内" : "界外";
}

// 使用缩放和滚动后的完整画布包围框，不用视口或设备的外接矩形。
export function pickedPoint(box: Pick<DOMRect, "left" | "top" | "width" | "height">, clientX: number, clientY: number) {
  if (
    ![box.left, box.top, box.width, box.height, clientX, clientY].every(Number.isFinite) ||
    box.width <= 0 ||
    box.height <= 0
  )
    return;
  const ratio = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
  return { x: ratio((clientX - box.left) / box.width), y: ratio((clientY - box.top) / box.height) };
}

export function frameView({ left, right, top, bottom }: { left: number; right: number; top: number; bottom: number }) {
  const span = Math.max(right - left, bottom - top);
  return {
    point: { x: (left + right) / 2, y: (top + bottom) / 2 },
    zoom: Math.max(100, Math.min(300, Math.floor(2 / span) * 50)),
  };
}

export type MapMarker = { item: Asset; point: Point; control?: string };

// 仅按图面像素分组，组中心用于摆放数量标签，不是设备坐标。
export function markerGroups(markers: MapMarker[], size: { width: number; height: number }) {
  const columns = Math.max(1, Math.min(18, Math.floor(size.width / 96)));
  const rows = Math.max(1, Math.min(10, Math.floor(size.height / 88)));
  if (markers.length <= Math.max(16, Math.min(60, columns * rows))) return;
  const cells = new Map<number, MapMarker[]>();
  for (const marker of markers) {
    const column = Math.min(columns - 1, Math.floor(marker.point.x * columns));
    const row = Math.min(rows - 1, Math.floor(marker.point.y * rows));
    const cell = row * columns + column;
    const members = cells.get(cell);
    if (members) members.push(marker);
    else cells.set(cell, [marker]);
  }
  return Array.from(cells, ([cell, members]) => ({
    key: `${columns}-${rows}-${cell}`,
    x: ((cell % columns) + 0.5) / columns,
    y: (Math.floor(cell / columns) + 0.5) / rows,
    members,
  })).sort((a, b) => a.y - b.y || a.x - b.x);
}
