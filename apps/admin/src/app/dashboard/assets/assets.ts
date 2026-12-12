import { jsonRequest, stationPath } from "@/lib/api";
import type { DeviceDetail, Role } from "@/lib/power";

export type Area = {
  id: string;
  name: string;
  deviceCount: number;
  children: Area[];
};

export type AssetType = { type: string; models: string[]; deviceCount: number };
export type Model = { model: string; type: string; manufacturer: string; deviceCount: number; deviceIds: string[] };
export type Part = { id: string; deviceId: string; name: string; model: string; serialNumber: string };
export type Point = { x: number; y: number };
export type Asset = DeviceDetail & {
  areaId: string;
  areaName: string;
  areaPath: string[];
  manufacturer: string;
  componentCount: number;
  marked: boolean;
  locked: boolean;
  version: number;
  position: Point | null;
  updatedAt: string | null;
};
export type Detail = Asset & { components: Part[] };
export type Stats = {
  total: number;
  capacityMW: number;
  componentCount: number;
  marked: number;
  unmarked: number;
  locked: number;
  byStatus: Record<Asset["status"], number>;
  byType: Record<string, number>;
  byModel: Record<string, number>;
  byArea: Record<string, number>;
};

export function flattenAreas(root: Area): Area[] {
  return [root, ...root.children.flatMap(flattenAreas)];
}

export const emptyFilters = { q: "", type: "", model: "", status: "", marking: "" };
export type Filters = typeof emptyFilters;

export function assetQuery(areaId: string, filters: Filters) {
  const { q, type, model, status, marking } = filters;
  const params = new URLSearchParams({ areaId });
  if (q.trim()) params.set("q", q.trim());
  if (type) params.set("type", type);
  if (model) params.set("model", model);
  if (status) params.set("status", status);
  if (marking === "marked" || marking === "unmarked") params.set("marked", String(marking === "marked"));
  if (marking === "locked" || marking === "unlocked") params.set("locked", String(marking === "locked"));
  return `?${params.toString()}`;
}

export function asPercent(ratio: number) {
  return String(Number((ratio * 100).toFixed(6)));
}

export function pointFromPercent(x: string, y: string): Point | null {
  const valid = (s: string) => /^\d{1,3}(\.\d{1,6})?$/.test(s) && Number(s) <= 100;
  if (!valid(x) || !valid(y)) return null;
  return { x: Number(x) / 100, y: Number(y) / 100 };
}

export function positionLabel(asset: Asset) {
  if (!asset.position) return "未标注";
  return `X ${asPercent(asset.position.x)}% · Y ${asPercent(asset.position.y)}%`;
}

export type PositionChange = Point | { locked: boolean } | { x: null; y: null };

export function savePosition(role: Role, asset: Asset, change: PositionChange, signal: AbortSignal) {
  const path = stationPath(asset.stationId, `assets/${encodeURIComponent(asset.id)}/position`);
  return jsonRequest<Detail>(role, path, signal, {
    method: "PUT",
    body: { ...change, version: asset.version },
  });
}
