import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { DeviceDetail, Role } from "@/lib/power";

import { targetKey, validAssignment } from "./plant-nodes";

export type Area = {
  id: string;
  name: string;
  deviceIds?: string[];
  deviceCount: number;
  children: Area[];
};

export type AssetType = { type: string; models: string[]; deviceCount: number };
export type ModelClass = {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  stationId?: string;
  custom?: boolean;
  version?: number;
  catalogVersion?: number;
};
export type Binding = { modelClassId: string; version: number };
export type BindingEntry = Binding & {
  deviceId: string;
  beforeModelClassId: string;
  reason: string;
  role: Role;
  at: string;
};
export type Specifications = {
  parameters?: { name: string; value: number; unit: string }[];
  maintenanceRecords?: { id: string; deviceId: string; at: string; title: string; result: string }[];
};
export type ModelFile = { id: string; name: string; uploadedAt: string | null };
export type Parameter = {
  name: string;
  value: number | string;
  unit: string;
  lineId?: string;
  version?: number;
  sourceLine?: number;
};
export type Model = Specifications & {
  productName?: string;
  modelNote?: string;
  attachments?: ModelFile[];
  sampleParameters?: Parameter[];
  model: string;
  type: string;
  manufacturer: string;
  deviceCount: number;
  deviceIds: string[];
};
export type Part = {
  id: string;
  stationId?: string;
  deviceId: string;
  name: string;
  model: string;
  serialNumber: string;
  quantity?: number;
  unit?: string;
  manufacturer?: string;
  properties?: Parameter[];
};
export type Point = { x: number; y: number };
export type PositionRecord = {
  version: number;
  longitude: string | null;
  latitude: string | null;
  operation: "在运" | "未投运" | null;
};
export type PlantTarget =
  | { kind: "primary"; voltageKv: string }
  | { kind: "auxiliary" | "secondary" }
  | { kind: "collector"; lineName: string; arrayName: string }
  | { kind: "outgoing"; lineName: string };
export type PlantAssignment =
  | { version: number; target: PlantTarget | null; released?: never }
  | { version: number; target: null; released: true };
export type Asset = DeviceDetail & {
  plantAssignment?: PlantAssignment;
  positionRecord?: PositionRecord;
  bayCode?: string;
  binding?: Binding;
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
export type Detail = Asset &
  Specifications & {
    components?: Part[];
    specificationVersion?: number;
    lineParameters?: Parameter[];
    sampleProfile?: {
      operation: string;
      purchase: { batch: string; supplier: string; date: string; quantity: number; unit: string };
    };
  };
export type DeviceSection = "components" | "parameters" | "maintenance";
export type OpenDevice = (id: string, section?: DeviceSection) => void;
export type ManualModules = { records: number; recorded: number; quantity: number | null };
export type Stats = {
  stationId: string;
  manualModules?: ManualModules;
  approvedMW?: number | null;
  connectedMW?: number | null;
  stationName?: string;
  owner?: string;
  energyType?: string;
  byModelClass?: Record<string, number>;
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

export function matchesStationName(expected: string, reported?: string | null) {
  if (reported === undefined || reported === null) return true;
  return typeof reported === "string" && (!reported.trim() || reported.trim() === expected.trim());
}

export const emptyFilters = { q: "", type: "", model: "", status: "", marking: "", locked: "", modelClassId: "" };
export type Filters = typeof emptyFilters;

export async function assignPlantDevice(role: Role, item: Asset, target: PlantTarget, signal: AbortSignal) {
  if (role !== "operator") throw new ApiError("仅本站运行员可登记设备归属。", 403);
  const previous = item.plantAssignment;
  if (!previous || !validAssignment(previous)) throw new ApiError("请刷新本站设备归属。", 409);
  const path = stationPath(item.stationId, `assets/${encodeURIComponent(item.id)}/plant-assignment`);
  const saved = await jsonRequest<Asset | null>(role, path, signal, {
    method: "PUT",
    body: { version: previous.version, target, confirmed: true },
  });
  const result = saved?.plantAssignment;
  if (
    !saved ||
    saved.stationId !== item.stationId ||
    saved.id !== item.id ||
    !result?.target ||
    !validAssignment(result) ||
    result.version !== previous.version + 1 ||
    targetKey(result.target) !== targetKey(target)
  ) {
    throw new ApiError("绑定回执与本站设备、归属或版本不符，请刷新核对。", 409);
  }
  return result;
}

export function assetQuery(areaId: string, filters: Filters) {
  const { q, type, model, status, marking, locked, modelClassId } = filters;
  const params = new URLSearchParams({ areaId });
  if (q.trim()) params.set("q", q.trim());
  if (type) params.set("type", type);
  if (model) params.set("model", model);
  if (status) params.set("status", status);
  if (marking === "marked" || marking === "unmarked") params.set("marked", String(marking === "marked"));
  if (locked) params.set("locked", locked);
  if (modelClassId) params.set("modelClassId", modelClassId);
  return `?${params.toString()}`;
}

export function asPercent(ratio: number) {
  return String(Number((ratio * 100).toFixed(6)));
}

// 手工输入只替换改动的轴。图上选点则同时更新两轴的精确值，即使百分比显示相同。
export function positionDraft(reference: Point | null) {
  return { x: reference ? asPercent(reference.x) : "", y: reference ? asPercent(reference.y) : "", reference };
}

export function pointFromPercent(x: string, y: string, reference?: Point | null): Point | null {
  const valid = (s: string) => /^\d{1,3}(\.\d{1,6})?$/.test(s) && Number(s) <= 100;
  if (!valid(x) || !valid(y)) return null;
  const axis = (input: string, previous?: number) =>
    previous !== undefined && Number(input) === Number(asPercent(previous)) ? previous : Number(input) / 100;
  return { x: axis(x, reference?.x), y: axis(y, reference?.y) };
}

export function pointLabel(point: Point) {
  return `X ${asPercent(point.x)}% · Y ${asPercent(point.y)}%`;
}

export function positionLabel(asset: Asset) {
  return asset.position ? pointLabel(asset.position) : "未标注";
}

export type PositionChange = Point | { locked: boolean } | { x: null; y: null; reason?: string };

export const positionActions = {
  mark: "标注",
  move: "移动",
  clear: "清除标注",
  lock: "锁定",
  unlock: "解锁",
  save: "原值保存",
};

export type PositionEntry = Pick<Asset, "stationId" | "areaId" | "areaName" | "version" | "position" | "locked"> & {
  deviceId: string;
  deviceName: string;
  beforeVersion: number;
  beforePosition: Point | null;
  beforeLocked: boolean;
  action: keyof typeof positionActions;
  role: Role;
  at: string;
  reason: string | null;
};

export function positionHistoryPath(asset: Asset) {
  return stationPath(asset.stationId, `assets/${encodeURIComponent(asset.id)}/position/history`);
}

function validPoint(point: Point | null | undefined) {
  return point === null || (!!point && [point.x, point.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1));
}

export function validPositionHistory(asset: Asset, rows: PositionEntry[]) {
  // 旧版只有当时的最新点，不能按当前版本推算历史条数。
  return (
    Array.isArray(rows) &&
    rows.every(
      (row, index) =>
        row?.stationId === asset.stationId &&
        row.deviceId === asset.id &&
        [row.deviceName, row.areaId, row.areaName].every((value) => typeof value === "string" && value.trim()) &&
        Number.isSafeInteger(row.version) &&
        row.version > 1 &&
        row.beforeVersion === row.version - 1 &&
        (!index || row.version < rows[index - 1].version) &&
        validPoint(row.beforePosition) &&
        validPoint(row.position) &&
        typeof row.beforeLocked === "boolean" &&
        typeof row.locked === "boolean" &&
        Object.hasOwn(positionActions, row.action) &&
        row.role === "operator" &&
        typeof row.at === "string" &&
        Number.isFinite(Date.parse(row.at)) &&
        (row.reason === null || typeof row.reason === "string"),
    )
  );
}

export function matchesPositionClear(asset: Asset, saved: Asset, rows: PositionEntry[], reason?: string) {
  if (!validPositionHistory(asset, rows)) return false;
  const entry = rows.find((row) => row.version === saved.version);
  return (
    !!entry &&
    entry.action === "clear" &&
    entry.beforeVersion === asset.version &&
    entry.deviceName === asset.name &&
    saved.name === asset.name &&
    entry.areaId === asset.areaId &&
    entry.areaName === asset.areaName &&
    saved.areaName === asset.areaName &&
    entry.beforePosition?.x === asset.position?.x &&
    entry.beforePosition?.y === asset.position?.y &&
    entry.beforeLocked === asset.locked &&
    entry.position === null &&
    entry.locked === saved.locked &&
    entry.at === saved.updatedAt &&
    entry.reason === (reason?.trim() || null)
  );
}

export async function savePosition(role: Role, asset: Asset, change: PositionChange, signal: AbortSignal) {
  if (role !== "operator") throw new ApiError("当前角色只读，不能修改位置。", 403);
  if (asset.locked && "x" in change) throw new ApiError("位置已锁定，请先解锁。", 409);
  if (!("x" in change) || change.x !== null) return updatePosition(role, asset, change, signal);
  if (!asset.marked || !asset.position) throw new ApiError("当前设备未标注，请重新加载核对。", 409);

  // 位置回执不含清除原因。只读核对同一次留版，结果不明时沿用冲突保护，禁止重发。
  try {
    const saved = await updatePosition(role, asset, change, signal);
    const rows = await jsonRequest<PositionEntry[]>(role, positionHistoryPath(asset), signal);
    if (matchesPositionClear(asset, saved, rows, change.reason)) return saved;
  } catch (error) {
    if (signal.aborted || (error instanceof ApiError && error.status === 409)) throw error;
  }
  throw new ApiError("清除回执与标注履历暂未核清。", 409);
}

async function updatePosition(role: Role, asset: Asset, change: PositionChange, signal: AbortSignal) {
  const path = stationPath(asset.stationId, `assets/${encodeURIComponent(asset.id)}/position`);
  const saved = await jsonRequest<Detail | null>(role, path, signal, {
    method: "PUT",
    body: { ...change, version: asset.version },
  });
  let expected = asset.position;
  if ("x" in change) expected = change.x === null ? null : change;
  if (
    !saved ||
    saved.stationId !== asset.stationId ||
    saved.id !== asset.id ||
    saved.areaId !== asset.areaId ||
    saved.version !== asset.version + 1 ||
    saved.locked !== ("locked" in change ? change.locked : asset.locked) ||
    saved.marked !== (expected !== null) ||
    (expected ? saved.position?.x !== expected.x || saved.position?.y !== expected.y : saved.position !== null)
  ) {
    throw new ApiError("标注保存结果与当前设备、版本或位置不符，请重新加载核对。", 409);
  }
  return saved;
}
