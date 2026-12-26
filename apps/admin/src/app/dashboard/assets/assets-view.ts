import type { BusinessView } from "../_components/workspace/business";
import { type Section, sections } from "../records/records";

export const stationViews = [
  ["geography", "地理位置"],
  ["basics", "基础数据"],
  ["production", sections.production.label],
  ["inspections", sections.inspections.label],
  ["defects", sections.defects.label],
] as const;
export type StationView = (typeof stationViews)[number][0];

export function isStationView(view: string): view is StationView {
  return stationViews.some(([key]) => key === view);
}

export function assetsViewFor(business?: BusinessView, atStation = true) {
  switch (business) {
    case "operations":
      return atStation ? "geography" : "devices";
    case "positions":
      return atStation ? "positions" : "devices";
    case "models":
    case "classifications":
      return business;
    case "asset-statistics":
      return "stats";
    default:
      return "devices";
  }
}

export function recordsPath(section: Section, year: string) {
  if (section === "defects") return "defects";
  return section === "production" ? `production/tasks?year=${year}` : `inspections?year=${year}`;
}
