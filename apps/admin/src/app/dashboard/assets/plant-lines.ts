import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { type Role, roles } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { type ManualRow, runStates } from "../devices/register-manual";
import { findPlantNode, type PlantNode, targetKey } from "./plant-nodes";

export const lineFields = [
  ["bayCode", "设备间隔编码", 64],
  ["name", "设备名称", 80],
  ["type", "设备类型", 40],
  ["model", "设备型号", 80],
  ["manufacturer", "型号厂家", 80],
] as const;
export type LineFields = Pick<ManualRow, (typeof lineFields)[number][0] | "runState">;
export type LineTarget = {
  stationId: string;
  kind: "collector" | "outgoing";
  lineName: string;
};
export type LineRecord = LineTarget & {
  version: number;
  profile: (LineFields & { lineParameters?: { name: string; value: string }[] }) | null;
};
export type LineRevision = LineRecord & {
  profile: NonNullable<LineRecord["profile"]>;
  role: Role;
  at: string;
};

export function isLineNode(node?: PlantNode) {
  const preset = node?.preset;
  return preset && (preset.kind === "collector" || preset.kind === "outgoing") && !preset.arrayName;
}

// 只带入用户选中的手工台账字段，不把内部资产编号、线路名或成员编号写成间隔编码。
export function lineFieldsFrom(row?: LineFields | null): LineFields {
  return {
    bayCode: trimFormText(row?.bayCode ?? ""),
    name: trimFormText(row?.name ?? ""),
    type: trimFormText(row?.type ?? ""),
    model: trimFormText(row?.model ?? ""),
    manufacturer: trimFormText(row?.manufacturer ?? ""),
    runState: row?.runState ?? "未登记",
  };
}

export function sameFields(a: LineFields, b: LineFields) {
  return a.runState === b.runState && lineFields.every(([key]) => a[key] === b[key]);
}

function validLine(row: LineRecord | null, station: string): row is LineRecord {
  if (
    !row ||
    row.stationId !== station ||
    (row.kind !== "collector" && row.kind !== "outgoing") ||
    typeof row.lineName !== "string" ||
    !row.lineName.trim() ||
    !Number.isSafeInteger(row.version)
  )
    return false;
  const fields = row.profile;
  if (row.version === 0) return fields === null;
  return (
    row.version > 0 &&
    !!fields &&
    runStates.includes(fields.runState) &&
    lineFields.every(([key, , max]) => typeof fields[key] === "string" && Array.from(fields[key]).length <= max) &&
    !!fields.name.trim()
  );
}

export function lineRows(node: PlantNode, station: string, rows: LineRecord[]) {
  if (!isLineNode(node) || node.areaId !== station || !Array.isArray(rows)) return;
  const byKey = new Map<string, LineRecord>();
  for (const row of rows) {
    if (!validLine(row, station) || byKey.has(targetKey(row))) return;
    byKey.set(targetKey(row), row);
  }
  const targets = node.preset?.lineName ? [node] : node.children;
  const result: { line: PlantNode; row: LineRecord }[] = [];
  for (const line of targets) {
    const row = byKey.get(line.key);
    if (!row || row.kind !== node.preset?.kind || line.areaId !== station || row.lineName !== line.preset?.lineName)
      return;
    result.push({ line, row });
  }
  return result;
}

export function lineHistoryPath({ stationId, kind, lineName }: LineTarget) {
  const query = new URLSearchParams({ view: "history", kind, lineName });
  return stationPath(stationId, `assets/plant-lines?${query}`);
}

function validRevision(row: LineRevision, station: string) {
  return (
    validLine(row, station) &&
    !!row.profile &&
    row.lineName === row.lineName.trim() &&
    Array.from(row.lineName).length <= 40 &&
    Object.hasOwn(roles, row.role) &&
    typeof row.at === "string" &&
    Number.isFinite(Date.parse(row.at))
  );
}

export function validLineArchive(rows: LineRevision[], station: string, nodes: PlantNode[]) {
  if (!Array.isArray(rows)) return false;
  const keys = new Set<string>();
  for (const row of rows) {
    if (!validRevision(row, station)) return false;
    const key = targetKey(row);
    if (keys.has(key) || findPlantNode(nodes, key)) return false;
    keys.add(key);
  }
  return true;
}

export function validLineHistory(rows: LineRevision[], line: LineRecord) {
  return (
    Array.isArray(rows) &&
    rows.every(
      (row, i) =>
        validRevision(row, line.stationId) &&
        row.kind === line.kind &&
        row.lineName === line.lineName &&
        (i === 0 ? row.version === line.version : row.version < rows[i - 1].version),
    )
  );
}

export async function saveLine(role: Role, row: LineRecord, profile: LineFields, signal: AbortSignal) {
  if (role !== "operator") throw new ApiError("仅本站运行员可维护线路档案。", 403);
  const { stationId, kind, lineName, version } = row;
  const saved = await jsonRequest<LineRecord | null>(role, stationPath(stationId, "assets/plant-lines"), signal, {
    method: "PUT",
    body: { kind, lineName, version, profile, confirmed: true },
  });
  if (
    !validLine(saved, stationId) ||
    saved.kind !== kind ||
    saved.lineName !== lineName ||
    saved.version !== version + 1 ||
    !saved.profile ||
    !sameFields(saved.profile, profile)
  )
    throw new ApiError("回执与本站线路、版本或档案内容不一致，请刷新核对。", 409);
  return saved;
}
