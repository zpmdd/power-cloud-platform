import type { Point } from "./assets";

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
