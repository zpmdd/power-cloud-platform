import { useEffect, useState } from "react";

// 虚构站正交俯视图。站内矩形和站房锚点均以全图左上角为原点，单位为像素。
const version = "solar-site-v1";
const solar = {
  stationId: "S1",
  version,
  url: `/demo/${version}.png`,
  width: 2000,
  height: 1400,
  site: { x: 200, y: 200, width: 1600, height: 1000 },
  anchor: { x: 1420, y: 856 },
} as const;

export type StationMap = typeof solar;

export function stationMap(stationId?: string) {
  return stationId === solar.stationId ? solar : undefined;
}

export function useStationMap(stationId?: string) {
  const map = stationMap(stationId);
  const [ready, setReady] = useState<StationMap>();
  useEffect(() => {
    setReady(undefined);
    if (!map) return;
    let current = true;
    const image = new Image();
    image.src = map.url;
    void image
      .decode()
      .then(() => {
        if (current && image.naturalWidth === map.width && image.naturalHeight === map.height) setReady(map);
      })
      .catch(() => {
        if (current) setReady(undefined);
      });
    return () => {
      current = false;
    };
  }, [map]);
  return ready === map ? ready : undefined;
}

// 手选图没有站房坐标，沿用居中、等比包含在整个视口的图面。
export function fitStationMap(map: StationMap | undefined, width: number, height: number, zoom: number) {
  const scale = map ? Math.min(width / map.width, height / map.height) * zoom : zoom;
  const w = (map?.width ?? width) * scale;
  const h = (map?.height ?? height) * scale;
  const u = map ? map.anchor.x / map.width : 0.5;
  const v = map ? map.anchor.y / map.height : 0.5;
  return {
    width: w,
    height: h,
    x: w * u,
    y: h * v,
    scrollLeft: Math.max(0, w - width) * u,
    scrollTop: Math.max(0, h - height) * v,
  };
}
