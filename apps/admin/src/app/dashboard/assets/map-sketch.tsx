import { useId } from "react";

import { stationOutline } from "./asset-map";
import type { Area } from "./assets";

// 本地虚构分区使用与站内点位相同的百分比坐标。移动设备不移动区域边界。
const shapes = [
  {
    code: "A1",
    name: "发电区",
    vertices: [
      [7, 14],
      [43, 14],
      [47, 20],
      [47, 65],
      [41, 73],
      [11, 73],
      [7, 68],
    ],
    color: "text-teal-700 dark:text-teal-300",
  },
  {
    code: "A11",
    name: "一号方阵",
    vertices: [
      [10, 17],
      [39, 17],
      [43, 21],
      [43, 34],
      [10, 34],
    ],
    color: "text-blue-700 dark:text-blue-300",
  },
  {
    code: "A12",
    name: "二号方阵",
    vertices: [
      [10, 49],
      [43, 49],
      [43, 63],
      [38, 69],
      [10, 69],
    ],
    color: "text-violet-700 dark:text-violet-300",
  },
  {
    code: "A2",
    name: "升压区",
    vertices: [
      [55, 18],
      [82, 18],
      [91, 26],
      [91, 42],
      [59, 42],
      [55, 37],
    ],
    color: "text-orange-700 dark:text-orange-300",
  },
  {
    code: "A3",
    name: "观测区",
    vertices: [
      [56, 53],
      [80, 53],
      [84, 57],
      [84, 72],
      [56, 72],
    ],
    color: "text-rose-700 dark:text-rose-300",
  },
];

export function sketchArea(stationId: string, area: Area) {
  if (!stationOutline(stationId) && !/^T[0-9a-f]{12}$/.test(stationId)) return;
  const shape = shapes.find((item) => area.id === `${stationId}-${item.code}` && area.name === item.name);
  if (!shape) return;
  const xs = shape.vertices.map(([x]) => x / 100);
  const ys = shape.vertices.map(([, y]) => y / 100);
  return {
    bounds: { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) },
    polygon: shape.vertices.map(([x, y]) => `${x},${y}`).join(" "),
    color: shape.color,
  };
}

export function SketchBackground() {
  const id = useId();
  return (
    <svg
      aria-hidden
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 size-full opacity-45 dark:opacity-25"
    >
      <defs>
        <pattern id={id} width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 0h3.7v2.9H0z" fill="#53849b" stroke="#205571" strokeWidth=".15" />
          <path d="M0 1.45H4M1.9 0v3" stroke="#c8e7ee" strokeWidth=".15" />
        </pattern>
      </defs>
      <path fill="#92b99c" opacity=".47" d="M0 0h100v100H0z" />
      <path fill="#63997c" opacity=".55" d="M0 6L27 0H0zM0 65L24 93H42L68 100H0zM100 64L89 79L86 100H100z" />
      <path fill="none" d="M0 40H49L54 46H100M51 0V89L64 100M51 11L96 11M64 84H0" stroke="#d0bb87" strokeWidth="2" />
      <path fill="none" d="M0 40H49L54 46H100M51 0V89L64 100M51 11L96 11M64 84H0" stroke="#ffffec" strokeWidth="1.1" />
      <path fill={`url(#${id})`} d="M12 20H39V32H12zM12 52H39V64H12z" />
      <path fill="#afbac3" stroke="#536776" strokeWidth=".35" d="M62 22H73V36H62zM76 24H87V36H76zM63 60H70V65H63z" />
    </svg>
  );
}
