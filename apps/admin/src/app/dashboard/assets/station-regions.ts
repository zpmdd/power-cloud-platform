import type { RegionNode, Station } from "@/lib/power";

type City = RegionNode & { stations: Station[] };
type Province = RegionNode & { cities: Map<string, City>; count: number };

function valid(value?: RegionNode) {
  return [value?.id, value?.name].every(
    (s) => typeof s === "string" && s.trim() !== "" && s === s.trim() && !/\p{C}/u.test(s),
  );
}

// 只处理当前工作台提供的授权站点。旧版省略分组时保留原有选站方式。
export function groupStations(stations: Station[]) {
  if (stations.every((site) => site.region === undefined)) return { kind: "legacy" } as const;
  const provinces = new Map<string, Province>();
  const seen = new Map<string, Station>();
  const conflict = { kind: "conflict" } as const;
  for (const site of stations) {
    const region = site.region;
    if (!region || !valid(site) || !valid(region.province) || !valid(region.city)) return conflict;
    const { province, city } = region;
    const owner: Province = provinces.get(province.id) ?? { ...province, count: 0, cities: new Map() };
    // 市编号在所属省内唯一，同名的省、市或站不合并。
    const group: City = owner.cities.get(city.id) ?? { ...city, stations: [] };
    if (owner.name !== province.name || group.name !== city.name) return conflict;

    const existing = seen.get(site.id);
    if (existing) {
      if (
        existing.name !== site.name ||
        existing.capacityMW !== site.capacityMW ||
        existing.region?.province.id !== province.id ||
        existing.region.city.id !== city.id
      )
        return conflict;
      continue;
    }
    seen.set(site.id, site);
    group.stations.push(site);
    owner.count++;
    owner.cities.set(city.id, group);
    provinces.set(province.id, owner);
  }
  return { kind: "ready", provinces: Array.from(provinces.values()), count: seen.size } as const;
}

export function regionLabels(rows: RegionNode[]) {
  const visible = (node: RegionNode) => node.name.normalize("NFKC").replace(/\s+/gu, " ").toLowerCase();
  const names = new Set<string>();
  const ambiguous = new Set<string>();
  for (const row of rows) {
    const name = visible(row);
    if (names.has(name)) ambiguous.add(name);
    names.add(name);
  }
  return (row: RegionNode) => (ambiguous.has(visible(row)) ? `${row.name} · ${row.id}` : row.name);
}
