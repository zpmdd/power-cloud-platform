import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import type { Asset, PositionRecord } from "./assets";

export type RecordAction = "设置经纬度" | "登记投运状态";
export type RecordChange =
  | { longitude: string; latitude: string }
  | { operation: NonNullable<PositionRecord["operation"]> };

export function validDegrees(longitude: unknown, latitude: unknown) {
  const degree = (value: unknown, limit: number) =>
    typeof value === "string" && /^-?[0-9]{1,3}(?:\.[0-9]{1,6})?$/.test(value) && Math.abs(Number(value)) <= limit;
  return degree(longitude, 180) && degree(latitude, 90);
}

export function plantRecord(item: Pick<Asset, "positionRecord">) {
  const row = item.positionRecord;
  if (!row || !Number.isSafeInteger(row.version) || row.version < 0) return;
  const empty = row.longitude === null && row.latitude === null;
  if (!empty && !validDegrees(row.longitude, row.latitude)) return;
  if (row.operation !== null && row.operation !== "在运" && row.operation !== "未投运") return;
  if ((row.version === 0) !== (empty && row.operation === null)) return;
  return row;
}

export function degreeLabel(row?: PositionRecord) {
  if (!row) return "未提供";
  return row.longitude === null ? "—" : `${row.longitude}°，${row.latitude}°`;
}

export function recordDraft(row?: PositionRecord) {
  return { longitude: row?.longitude ?? "", latitude: row?.latitude ?? "", operation: row?.operation ?? "" };
}

export function recordChange(
  row: PositionRecord | undefined,
  action: RecordAction,
  { longitude, latitude, operation }: ReturnType<typeof recordDraft>,
): RecordChange | undefined {
  if (!row) return;
  if (action === "登记投运状态") {
    if ((operation === "在运" || operation === "未投运") && operation !== row.operation) return { operation };
  } else if (validDegrees(longitude, latitude) && (longitude !== row.longitude || latitude !== row.latitude)) {
    return { longitude, latitude };
  }
}

export async function saveRecord(
  role: Role,
  item: Asset,
  change: RecordChange,
  confirmed: boolean,
  signal: AbortSignal,
) {
  const previous = plantRecord(item);
  if (role !== "operator") throw new ApiError("当前角色只读，不能登记设备资料。", 403);
  if (!previous || item.locked) throw new ApiError("请重读设备资料并核对位置锁。", 409);
  if (!confirmed) throw new ApiError("请确认仅登记本机虚构资料。", 400);
  const saved = await jsonRequest<Asset | null>(
    role,
    stationPath(item.stationId, `assets/${encodeURIComponent(item.id)}/position-record`),
    signal,
    { method: "PUT", body: { ...change, confirmed, version: item.version, recordVersion: previous.version } },
  );
  const next = saved && plantRecord(saved);
  const expected = { ...previous, ...change };
  if (
    !saved ||
    !next ||
    saved.id !== item.id ||
    saved.stationId !== item.stationId ||
    saved.areaId !== item.areaId ||
    saved.version !== item.version ||
    saved.locked !== false ||
    saved.marked !== item.marked ||
    saved.position?.x !== item.position?.x ||
    saved.position?.y !== item.position?.y ||
    next.version !== previous.version + 1 ||
    next.longitude !== expected.longitude ||
    next.latitude !== expected.latitude ||
    next.operation !== expected.operation
  )
    throw new ApiError("资料回执与本站设备、版本或填写内容不符，请重新加载核对。", 409);
  return next;
}
