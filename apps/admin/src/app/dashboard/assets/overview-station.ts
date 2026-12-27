import type { Station } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { businessHref } from "../_components/workspace/business";

// 地址只标明来源。本站选择随当前清单保留在内存中，普通菜单不会接续中途取消的跳转。
export const overviewOperationsHref = `${businessHref("operations")}?from=station-card`;
const requested = new WeakMap<Station[], string>();

export function requestOverviewStation(stations: Station[], id: string) {
  requested.set(stations, id);
}

export function takeOverviewStation(stations: Station[], id: string, href: string) {
  const target = requested.get(stations);
  requested.delete(stations);
  return href === overviewOperationsHref && target === id && stationOptions(stations).selectable(id);
}
