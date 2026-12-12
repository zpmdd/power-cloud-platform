import { ApiError, errorMessage, jsonRequest, stationPath } from "@/lib/api";
import type { Role, Station } from "@/lib/power";

import { type AssetType, assetQuery, type Filters, matchesStationName, type Stats } from "./assets";

type Attributes = { stationId: string; owner: string; energyType: string };
export type StationStats = Stats & Attributes & { stationName: string };

export function distinctStations(stations: Station[]) {
  return Array.from(new Map(stations.map((site) => [site.id, site])).values());
}

export async function verifyStations(role: Role, sites: Station[], signal: AbortSignal) {
  const current = await jsonRequest<Station[]>(role, "/stations", signal);
  const allowed = new Map(current.map((site) => [site.id, site]));
  if (
    allowed.size !== sites.length ||
    sites.some((site) => {
      const item = allowed.get(site.id);
      return !item || item.name !== site.name || item.capacityMW !== site.capacityMW;
    })
  ) {
    throw new ApiError("授权站点或装机资料已变化，请刷新授权站点。", 409);
  }
}

async function forStations<T>(sites: Station[], read: (site: Station) => Promise<T>) {
  return Promise.all(
    sites.map(async (site) => {
      try {
        return await read(site);
      } catch (error) {
        throw new ApiError(`${site.name} · ${errorMessage(error)}`, error instanceof ApiError ? error.status : 0);
      }
    }),
  );
}

export async function comparisonTypes(role: Role, sites: Station[], signal: AbortSignal) {
  await verifyStations(role, sites, signal);
  const groups = await forStations(sites, async (site) => {
    const types = await jsonRequest<AssetType[]>(role, stationPath(site.id, "assets/types"), signal);
    if (!Array.isArray(types) || types.some((entry) => !entry.type || !Array.isArray(entry.models))) {
      throw new ApiError("设备类型资料不完整", 409);
    }
    return types;
  });
  const models = new Map<string, Set<string>>();
  for (const entry of groups.flat()) {
    const choices = models.get(entry.type) ?? new Set<string>();
    for (const model of entry.models) choices.add(model);
    models.set(entry.type, choices);
  }
  return Array.from(models, ([type, choices]) => ({ type, models: Array.from(choices) }));
}

function count(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function checkStats(site: Station, row: Stats) {
  if (row.stationId !== site.id) throw new ApiError("统计结果与请求站点不匹配", 409);
  if (!matchesStationName(site.name, row.stationName)) {
    throw new ApiError("统计站名与授权站点不一致，请刷新授权站点", 409);
  }
  if (!Number.isFinite(row.capacityMW) || row.capacityMW < 0 || row.capacityMW !== site.capacityMW) {
    throw new ApiError("装机容量与站点资料不一致，请刷新授权站点", 409);
  }
  if (!row.byType || typeof row.byType !== "object" || Array.isArray(row.byType) || !row.byStatus) {
    throw new ApiError("设备分类或状态缺失", 409);
  }
  const byType = Object.values(row.byType);
  if (
    ![
      row.total,
      row.componentCount,
      row.marked,
      row.unmarked,
      row.byStatus.warning,
      row.byStatus.normal,
      ...byType,
    ].every(count) ||
    row.marked + row.unmarked !== row.total ||
    row.byStatus.normal + row.byStatus.warning !== row.total ||
    byType.reduce((sum, value) => sum + value, 0) !== row.total
  ) {
    throw new ApiError("设备数量或分类统计不完整", 409);
  }
}

export function comparisonStats(role: Role, sites: Station[], filters: Filters, signal: AbortSignal) {
  return forStations(sites, async (site): Promise<StationStats> => {
    // Area and model class identifiers belong to one station only.
    const query = assetQuery(site.id, { ...filters, modelClassId: "" });
    const row = await jsonRequest<Stats>(role, stationPath(site.id, `assets/stats${query}`), signal);
    checkStats(site, row);
    let { owner, energyType } = row;
    if (!owner?.trim() || !energyType?.trim()) {
      const profile = await jsonRequest<Partial<Attributes> & { name?: string }>(
        role,
        stationPath(site.id, "sites"),
        signal,
      );
      if (!matchesStationName(site.name, profile.name)) {
        throw new ApiError("档案站名与授权站点不一致，请刷新授权站点", 409);
      }
      if (profile.stationId !== site.id || !profile.owner?.trim() || !profile.energyType?.trim()) {
        throw new ApiError("站点档案缺少对应业主或能源类型", 409);
      }
      owner = profile.owner;
      energyType = profile.energyType;
    }
    return { ...row, stationName: site.name, owner, energyType };
  });
}

export function comparisonTable(rows: StationStats[], types: string[]) {
  const headers = [
    "电站（虚构样例）",
    "业主",
    "能源类型",
    "全站装机 (MW)",
    "设备 (台)",
    "部件 (件)",
    "已标注 (台)",
    "告警 (台)",
    ...types.map((kind) => `类型 · ${kind} (台)`),
  ];
  const values = rows.map((row) => [
    row.capacityMW,
    row.total,
    row.componentCount,
    row.marked,
    row.byStatus.warning,
    ...types.map((kind) => (Object.hasOwn(row.byType, kind) ? row.byType[kind] : 0)),
  ]);
  const totals = headers.slice(3).map((_, column) => values.reduce((sum, cells) => sum + cells[column], 0));
  return {
    headers,
    body: rows.map((row, index) => [
      `${row.stationName} · ${row.stationId}`,
      row.owner,
      row.energyType,
      ...values[index],
    ]),
    footer: [`合计 · ${rows.length} 站`, "", "", ...totals],
  };
}

export type ComparisonTable = ReturnType<typeof comparisonTable>;

function csvCell(value: string | number) {
  if (typeof value === "number") return String(value);
  const safe = /^[=+@-]/.test(value.trimStart().normalize("NFKC")) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function comparisonCSV(table: ComparisonTable, filters: Filters) {
  const selected = [
    filters.q.trim() && `关键词 ${filters.q.trim()}`,
    filters.type && `类型 ${filters.type}`,
    filters.model && `型号 ${filters.model}`,
    filters.status && (filters.status === "normal" ? "正常" : "告警"),
    filters.marking && (filters.marking === "marked" ? "已标注" : "未标注"),
    filters.locked && (filters.locked === "true" ? "已锁定" : "未锁定"),
  ].filter(Boolean);
  const scope = selected.length ? selected.join("、") : "全部设备";
  const lines = [
    [...table.headers, "设备筛选（不折算全站装机）"],
    ...[...table.body, table.footer].map((row) => [...row, scope]),
  ];
  return `\uFEFF${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
