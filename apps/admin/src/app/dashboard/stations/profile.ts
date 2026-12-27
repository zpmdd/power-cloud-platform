import type { Role, Station } from "@/lib/power";

export const statusNames = { active: "启用", inactive: "停用" };

export type ProfileVersion = {
  stationId: string;
  version: number;
  ownerAlias: string;
  description: string;
  status: keyof typeof statusNames;
  role: Role | "seed";
  at: string;
};

export type SiteProfile = ProfileVersion & {
  trial?: boolean;
  projectId?: string;
  name: string;
  capacityMW: number;
  approvedMW?: number | null;
  actualMW?: number | null;
  connectedMW?: number | null;
  address?: string | null;
  dispatchName?: string | null;
  ownerShortName?: string | null;
  stationType?: string | null;
  serviceStatus?: string | null;
  deviceCount: number;
  energyType: string;
  voltageLevel?: string | null;
  serviceMode?: string | null;
  project: string;
  productionDepartment?: string | null;
  owner: string;
  constructionDate: string;
  gridDate: string;
  operationDate: string;
};

export const capacity = (mw: number) => mw.toLocaleString("zh-CN", { maximumFractionDigits: 3 });

export function capacityCell(mw?: number | null) {
  return typeof mw === "number" && Number.isFinite(mw) && mw >= 0 ? mw.toFixed(3) : "—";
}

export function selectStations(previous: string[], ids: string[], checked: boolean) {
  return checked ? Array.from(new Set([...previous, ...ids])) : previous.filter((id) => !ids.includes(id));
}

const voltage = { key: "voltageLevel", label: "电压等级" } as const;
const service = { key: "serviceMode", label: "服务方式" } as const;
export const profileFields = [voltage, service] as const;
export const tableFields = [
  { key: "stationType", label: "电站类型" },
  service,
  { key: "serviceStatus", label: "电站状态" },
  voltage,
] as const;

export function fieldValue(
  profile: SiteProfile,
  key: (typeof tableFields)[number]["key"] | "dispatchName" | "ownerShortName" | "address",
) {
  const value = profile[key];
  return typeof value === "string" && value.trim() ? value.trim() : "未提供";
}

export function profileFacts(profile: SiteProfile) {
  return profileFields.map(({ key, label }) => [label, fieldValue(profile, key)]);
}

export function belongsToSite(site: Station, profile: SiteProfile) {
  return profile.stationId === site.id && profile.name === site.name && profile.capacityMW === site.capacityMW;
}

export const defaultFilters = {
  keyword: "",
  owner: "",
  stationId: "",
  status: "all",
  voltageLevel: "all",
  serviceMode: "all",
  stationType: "all",
  serviceStatus: "all",
  min: "",
  max: "",
};
export type Filters = typeof defaultFilters;

// 电站从授权清单选取。选择业主后只接受与主档相符的本站档案，不按别名推断归属。
export function stationsForOwner(stations: Station[], profiles: SiteProfile[], owner: string) {
  if (!owner) return stations;
  return stations.filter((site) => profiles.some((profile) => belongsToSite(site, profile) && profile.owner === owner));
}

export function matchesStation(site: Station, { stationId, min, max }: Filters) {
  return (
    (!stationId || stationId === site.id) &&
    (!min || site.capacityMW >= Number(min)) &&
    (!max || site.capacityMW <= Number(max))
  );
}

export function capacityError({ min, max }: Filters): string | undefined {
  if ([min, max].some((value) => value && (!/^\d+(\.\d*)?$/.test(value) || !Number.isFinite(Number(value))))) {
    return "装机容量请填写非负数字。";
  }
  if (min && max && Number(min) > Number(max)) return "装机容量下限不能大于上限。";
  return undefined;
}

export function matches(
  site: Station,
  profile: SiteProfile | undefined,
  filters: Filters,
  view: "cards" | "table" = "cards",
) {
  if (!matchesStation(site, filters)) return false;
  if (filters.owner && profile?.owner !== filters.owner) return false;
  if (filters.status !== "all" && profile?.status !== filters.status) return false;
  for (const { key } of tableFields) {
    if (filters[key] !== "all" && (!profile || fieldValue(profile, key) !== filters[key])) return false;
  }
  const keyword = filters.keyword.trim().toLowerCase();
  if (!keyword) return true;
  if (view === "cards") {
    return [
      site.id,
      site.name,
      profile?.project,
      profile?.owner,
      profile?.ownerAlias,
      profile?.energyType,
      profile?.description,
    ].some((value) => value?.toLowerCase().includes(keyword));
  }
  const values = [site.name, profile?.dispatchName, profile?.ownerShortName, profile?.address, profile?.voltageLevel];
  if (values.some((value) => typeof value === "string" && value.toLowerCase().includes(keyword))) return true;
  return [profile?.approvedMW, profile?.actualMW].some((mw) => {
    const text = capacityCell(mw);
    return text !== "—" && text.includes(keyword);
  });
}
