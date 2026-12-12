import type { RegionNode, Station } from "./power";

export type StationLocation = { stationId: string; taskId: string; recordDefectId?: string };

export function stationLocation(stations: Station[] | null | undefined, previous: StationLocation) {
  const station = stations?.find((site) => site.id === previous.stationId) ?? stations?.[0];
  const sameStation = station && station.id === previous.stationId;
  return {
    station,
    stationId: station?.id ?? "",
    taskId: sameStation ? previous.taskId : "",
    recordDefectId: sameStation ? previous.recordDefectId : undefined,
  };
}

// 授权响应须先有可核对的站号。保留重号供地区树核对，保留缺名站供用户识别和重试。
export function authorizedStations(value: unknown, allowed?: string[]): Station[] | null {
  if (!Array.isArray(value)) return null;
  const result: Station[] = [];
  for (const item of value) {
    if (!item || typeof item.id !== "string" || !item.id.trim() || item.id !== item.id.trim() || /\p{C}/u.test(item.id))
      return null;
    if (allowed && !allowed.includes(item.id)) continue;
    if (!Number.isFinite(item.capacityMW)) return null;
    result.push(item);
  }
  return result;
}

export function validNode(value?: RegionNode) {
  return [value?.id, value?.name].every(
    (s) => typeof s === "string" && s.trim() !== "" && s === s.trim() && !/\p{C}/u.test(s),
  );
}

export function regionLabels(rows: RegionNode[]) {
  const visible = (node: RegionNode) =>
    (validNode(node) ? node.name : "站名待核").normalize("NFKC").replace(/\s+/gu, " ").toLowerCase();
  const names = new Set<string>();
  const ambiguous = new Set<string>();
  for (const row of rows) {
    const name = visible(row);
    if (names.has(name)) ambiguous.add(name);
    names.add(name);
  }
  return (row: RegionNode) => {
    if (!validNode(row)) return typeof row.id === "string" && row.id.trim() ? `站名待核 · ${row.id}` : "站点待核";
    return ambiguous.has(visible(row)) ? `${row.name} · ${row.id}` : row.name;
  };
}

// 与工作台按编号找到的第一条记录保持一致。保留异常站点的提示，避免把无效名称当成可切换选项。
export function stationOptions(stations: Station[]) {
  const first = new Map<string, Station>();
  const blocked = new Set<string>();
  for (const site of stations) {
    if (typeof site.id !== "string" || !site.id.trim()) continue;
    const prior = first.get(site.id);
    if (!validNode(site) || (prior && (prior.name !== site.name || prior.capacityMW !== site.capacityMW))) {
      blocked.add(site.id);
    }
    if (!prior) first.set(site.id, site);
  }
  const sites = Array.from(first.values());
  return { sites, label: regionLabels(sites), selectable: (id: string) => first.has(id) && !blocked.has(id) };
}
