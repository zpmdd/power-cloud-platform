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
  project: string;
  owner: string;
  constructionDate: string;
  gridDate: string;
  operationDate: string;
};

export const defaultFilters = { keyword: "", status: "all", min: "", max: "" };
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
