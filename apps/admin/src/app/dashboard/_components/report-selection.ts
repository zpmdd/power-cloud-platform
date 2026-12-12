import type { OwnerSite } from "../reports/owner-data";

export type ReportSelection = { owner: string | null; stationId: string };

// 业主取自已授权站档的原名称。选择新业主时可选其首站，失效的站号则不可默默替换。
export function reportSites(rows: OwnerSite[], owner: string | null) {
  return owner === null ? rows : rows.filter((row) => row.owner === owner);
}

export function selectReportOwner(rows: OwnerSite[], current: ReportSelection, owner: string | null) {
  const sites = reportSites(rows, owner);
  const selected = sites.find((row) => row.id === current.stationId) ?? sites[0];
  return { owner, stationId: selected?.id ?? "" };
}
