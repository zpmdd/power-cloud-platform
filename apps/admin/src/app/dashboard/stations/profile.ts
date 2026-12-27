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

export const profileFields = [
  { key: "voltageLevel", label: "电压等级" },
  { key: "serviceMode", label: "服务方式" },
] as const;

export function fieldValue(profile: SiteProfile, key: (typeof profileFields)[number]["key"]) {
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

export function matches(site: Station, profile: SiteProfile | undefined, filters: Filters) {
  if (!matchesStation(site, filters)) return false;
  if (filters.owner && profile?.owner !== filters.owner) return false;
  if (filters.status !== "all" && profile?.status !== filters.status) return false;
  for (const { key } of profileFields) {
    if (filters[key] !== "all" && (!profile || fieldValue(profile, key) !== filters[key])) return false;
  }
  const keyword = filters.keyword.trim().toLowerCase();
  const values = [
    site.id,
    site.name,
    profile?.project,
    profile?.owner,
    profile?.ownerAlias,
    profile?.energyType,
    profile?.description,
  ];
  return !keyword || values.some((value) => value?.toLowerCase().includes(keyword));
}
