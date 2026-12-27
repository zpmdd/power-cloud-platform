import type { Role } from "@/lib/power";

import { defaultFilters, type Filters } from "./profile";

type TableScope = { role: Role; stationId: string };

// 重读站点会卸载清单。工作台每次访问都会新建 recent 数组，仅借用其引用，不向访问记录写入条件。
const pending = new WeakMap<string[], TableScope & { filters: Filters }>();

export function rememberTableFilters(visit: string[], { role, stationId }: TableScope, filters: Filters) {
  pending.set(visit, { role, stationId, filters });
}

export function initialTableFilters(visit: string[], { role, stationId }: TableScope) {
  const saved = pending.get(visit);
  return saved?.role === role && saved.stationId === stationId ? saved.filters : defaultFilters;
}

// 组件挂载完成再清除，保持初始化读取无副作用。
export function finishTableRefresh(visit: string[]) {
  pending.delete(visit);
}
