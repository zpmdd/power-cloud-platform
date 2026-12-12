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
  name: string;
  capacityMW: number;
  deviceCount: number;
  energyType: string;
  voltageLevel?: string | null;
  serviceMode?: string | null;
  project: string;
  owner: string;
  constructionDate: string;
  gridDate: string;
  operationDate: string;
};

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

export const defaultFilters = { keyword: "", status: "all", voltageLevel: "all", serviceMode: "all", min: "", max: "" };
export type Filters = typeof defaultFilters;

export function capacityError({ min, max }: Filters): string | undefined {
  if ([min, max].some((value) => value && (!/^\d+(\.\d*)?$/.test(value) || !Number.isFinite(Number(value))))) {
    return "装机容量请填写非负数字。";
  }
  if (min && max && Number(min) > Number(max)) return "装机容量下限不能大于上限。";
  return undefined;
}

export function matches(site: Station, profile: SiteProfile | undefined, filters: Filters) {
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
