import { cn } from "cn";

import { Button } from "@/components/ui/button";

import { boundaryRelation, type Control } from "./asset-map";
import { asPercent, type Point, pointLabel } from "./assets";

export type Probe = Point & { label?: string };

type Reference = {
  points?: readonly Control[];
  boundary: boolean;
  controls: boolean;
  probe?: Probe;
  locate: (point: Control) => void;
};

export function ReferenceLayer({ points, boundary, controls, probe, locate }: Reference) {
  return (
    <>
      {points && boundary && (
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
          className="pointer-events-none absolute inset-0 size-full text-sky-700 dark:text-sky-300"
        >
          <polygon
            points={points.map(({ x, y }) => `${asPercent(x)},${asPercent(y)}`).join(" ")}
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            fill="currentColor"
            fillOpacity="0.045"
          />
        </svg>
      )}
      {controls &&
        points?.map((point) => (
          <button
            key={point.label}
            type="button"
            onClick={() => locate(point)}
            title={`控制点 ${point.label} · ${pointLabel(point)}`}
            aria-label={`定位控制点 ${point.label}，${pointLabel(point)}`}
            aria-pressed={probe?.label === point.label}
            className={cn(
              "bg-card absolute grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-sm border border-sky-700 text-[0.625rem] font-semibold text-sky-700 hover:z-20 focus-visible:z-20 dark:border-sky-300 dark:text-sky-300",
              probe?.label === point.label &&
                "bg-sky-700 text-white ring-4 ring-sky-700/25 dark:bg-sky-300 dark:text-black",
            )}
            style={{ left: `${asPercent(point.x)}%`, top: `${asPercent(point.y)}%` }}
          >
            {point.label}
          </button>
        ))}
      {probe && !probe.label && (
        <span
          aria-hidden
          className="pointer-events-none absolute z-20 size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2 border-white bg-sky-700 ring-1 ring-sky-700"
          style={{ left: `${asPercent(probe.x)}%`, top: `${asPercent(probe.y)}%` }}
        />
      )}
    </>
  );
}

export function ReferenceKey({
  points,
  boundary,
  controls,
  probe,
  locate,
  clear,
  place,
  gridWidth,
}: Reference & {
  clear: () => void;
  place?: (point: Point) => void;
  gridWidth: number;
}) {
  return (
    <div className="mt-3 min-w-0 space-y-2 border-t pt-2 text-xs leading-relaxed">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">相对比例尺</span>
        <span
          role="img"
          aria-label="横向一格，图宽的 10%"
          className="h-1.5 shrink-0 border-x-2 border-b-2 border-current"
          style={{ width: gridWidth / 10 }}
        />
        <span>每格占图宽、高各 10%</span>
      </div>
      <p className="text-muted-foreground">左上角为原点，X 向右、Y 向下。仅供本地虚构示意，无实地距离和地理坐标。</p>
      {!points && <p>本站未配置虚构边界和控制点。</p>}
      {points && (boundary || controls) && (
        <>
          <p>
            {boundary && (
              <span
                aria-hidden
                className="mr-1 inline-block w-5 border-t-2 border-sky-700 align-middle dark:border-sky-300"
              />
            )}
            场站边界由 {points[0].label} 至 {points[points.length - 1].label}{" "}
            顺次闭合，独立于设备和区域框。界外点仍保留原归属。
          </p>
          {controls && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span>定位控制点（X%，Y%）</span>
              {points.map((point) => (
                <Button
                  type="button"
                  size="xs"
                  variant={probe?.label === point.label ? "default" : "outline"}
                  key={point.label}
                  aria-pressed={probe?.label === point.label}
                  onClick={() => locate(point)}
                >
                  {point.label} ({asPercent(point.x)}, {asPercent(point.y)})
                </Button>
              ))}
            </div>
          )}
        </>
      )}
      {probe && (
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" className="font-medium tabular-nums">
            {probe.label ? `控制点 ${probe.label}` : "读图选点"} · {pointLabel(probe)}
            {points && ` · ${boundaryRelation(points, probe)}`}
          </span>
          {place && probe.label && (
            <Button type="button" size="xs" variant="outline" onClick={() => place(probe)}>
              用此点预览
            </Button>
          )}
          <Button type="button" size="xs" variant="ghost" onClick={clear}>
            取消选点
          </Button>
        </div>
      )}
    </div>
  );
}
