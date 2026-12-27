import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { type Role, roles } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import type { Asset, PlantAssignment, PlantTarget } from "./assets";
import { targetKey, targetLabel, validAssignment } from "./plant-nodes";

type Origin = Pick<Asset, "stationId" | "areaId" | "areaName" | "areaPath">;
export type ReleaseExpected = Origin & {
  deviceId: string;
  deviceName: string;
  beforeVersion: number;
  beforeTarget: PlantTarget;
  branchMembers: number;
  branchRemaining: number;
  lineMembers?: number;
  lineRemaining?: number;
};
export type ReleaseImpact = { version: number; expected: ReleaseExpected };
export type AssignmentChange = PlantAssignment & {
  stationId: string;
  deviceId: string;
  at: string;
  role: Role;
} & (
    | { action: "assign"; beforeVersion?: number; beforeTarget?: PlantTarget | null }
    | (ReleaseExpected & { action: "release"; reason: string })
  );

export function releaseUnavailable(item: Asset) {
  const record = item.plantAssignment;
  if (!record || !validAssignment(record)) return "归属资料不完整，无法解除";
  if (record.released) return "已解除，当前在原分区";
  if (!record.target) return "原分区未核定，无可解除的归属";
}

export function assignmentPath(item: Asset) {
  return stationPath(item.stationId, `assets/${encodeURIComponent(item.id)}/plant-assignment`);
}

export function originalNodeKey({ stationId, areaId }: Origin) {
  return areaId === stationId ? `${stationId}/direct` : areaId;
}

export function assignmentPathLabel(target?: PlantTarget | null) {
  if (target === undefined) return "未记录";
  if (target === null) return "原分区";
  if (target.kind === "collector") return `厂区 / ${targetLabel(target)}`;
  if (target.kind === "outgoing") return targetLabel(target);
  return `升压站 / ${target.kind === "auxiliary" ? "一次设备 / 站用电系统" : targetLabel(target)}`;
}

function sameOrigin(item: Asset, origin: Origin) {
  return (
    item.stationId === origin.stationId &&
    item.areaId === origin.areaId &&
    item.areaName === origin.areaName &&
    Array.isArray(item.areaPath) &&
    item.areaPath[0] === item.stationId &&
    item.areaPath.at(-1) === item.areaId &&
    Array.isArray(origin.areaPath) &&
    item.areaPath.length === origin.areaPath.length &&
    item.areaPath.every((id, index) => id === origin.areaPath[index])
  );
}

function matchesBefore(item: Asset, expected: ReleaseExpected) {
  const current = item.plantAssignment;
  return !!(
    current?.target &&
    validAssignment(current) &&
    item.id === expected.deviceId &&
    item.name === expected.deviceName &&
    sameOrigin(item, expected) &&
    current.version === expected.beforeVersion &&
    expected.beforeTarget &&
    validAssignment({ version: expected.beforeVersion, target: expected.beforeTarget }) &&
    targetKey(current.target) === targetKey(expected.beforeTarget)
  );
}

export function matchesImpact(impact: ReleaseImpact, item: Asset, ledger: Asset[]) {
  const expected = impact.expected;
  if (!expected || impact.version !== expected.beforeVersion || !matchesBefore(item, expected)) return false;
  const original = ledger.find((row) => row.id === item.id);
  if (!original || !matchesBefore(original, expected)) return false;
  // 只用整站归属清单复核。集电线路含所有方阵，同名送出线路另计。
  const before = expected.beforeTarget;
  const key = targetKey(before);
  let branch = 0;
  let line = 0;
  for (const row of ledger) {
    if (row.stationId !== item.stationId || !validAssignment(row.plantAssignment)) return false;
    const target = row.plantAssignment?.target;
    if (!target) continue;
    if (targetKey(target) === key) branch++;
    if ("lineName" in target && target.kind === before.kind && target.lineName === before.lineName) line++;
  }
  if (expected.branchMembers !== branch || expected.branchRemaining !== branch - 1) return false;
  return "lineName" in before
    ? expected.lineMembers === line && expected.lineRemaining === line - 1
    : expected.lineMembers === undefined && expected.lineRemaining === undefined;
}

function validChange(row: AssignmentChange, item: Asset) {
  if (
    !row ||
    row.stationId !== item.stationId ||
    row.deviceId !== item.id ||
    !Object.hasOwn(roles, row.role) ||
    typeof row.at !== "string" ||
    !Number.isFinite(Date.parse(row.at)) ||
    !Number.isSafeInteger(row.version) ||
    row.version < 1
  )
    return false;
  if (row.beforeVersion !== undefined && row.beforeVersion !== row.version - 1) return false;
  if (row.beforeTarget != null && !validAssignment({ version: row.version - 1, target: row.beforeTarget }))
    return false;
  if (row.action === "assign")
    return !("released" in row) && validAssignment({ version: row.version, target: row.target });
  return (
    row.action === "release" &&
    row.released === true &&
    row.target === null &&
    !!row.beforeTarget &&
    row.beforeVersion === row.version - 1 &&
    typeof row.reason === "string" &&
    !!row.reason.trim() &&
    typeof row.areaName === "string" &&
    typeof row.areaId === "string" &&
    Array.isArray(row.areaPath) &&
    row.areaPath.every((id) => typeof id === "string") &&
    row.areaPath[0] === item.stationId &&
    row.areaPath.at(-1) === row.areaId
  );
}

export function matchesHistory(rows: AssignmentChange[], item: Asset) {
  const current = item.plantAssignment;
  if (!current || !validAssignment(current) || !Array.isArray(rows)) return false;
  if (!rows.length) return current.version === 0;
  if (!rows.every((row, i) => validChange(row, item) && (!i || row.version < rows[i - 1].version))) return false;
  const latest = rows[0];
  return (
    latest.version === current.version &&
    (current.target
      ? !!latest.target && targetKey(current.target) === targetKey(latest.target)
      : latest.released === true)
  );
}

export function matchesDestination(item: Asset, expected: ReleaseExpected) {
  const record = item.plantAssignment;
  return (
    item.id === expected.deviceId &&
    item.name === expected.deviceName &&
    sameOrigin(item, expected) &&
    !!record?.released &&
    validAssignment(record) &&
    record.version === expected.beforeVersion + 1
  );
}

export function releaseReason(text: string) {
  const reason = trimFormText(text);
  return Array.from(reason).length <= 200 &&
    !/[\p{C}\uFFFD]|[^\S ]/u.test(reason) &&
    !/^[=+@-]/.test(reason.normalize("NFKC"))
    ? reason
    : "";
}

export function matchesRelease(change: AssignmentChange, item: Asset, expected: ReleaseExpected, reason: string) {
  return (
    validChange(change, item) &&
    change.action === "release" &&
    change.role === "operator" &&
    change.reason === reason &&
    matchesBefore(item, change) &&
    change.branchMembers === expected.branchMembers &&
    change.branchRemaining === expected.branchRemaining &&
    change.lineMembers === expected.lineMembers &&
    change.lineRemaining === expected.lineRemaining
  );
}

export async function releaseAssignment(
  role: Role,
  item: Asset,
  impact: ReleaseImpact,
  reason: string,
  signal: AbortSignal,
) {
  const { version, expected } = impact;
  if (
    role !== "operator" ||
    !reason ||
    reason !== releaseReason(reason) ||
    version !== expected.beforeVersion ||
    !matchesBefore(item, expected)
  )
    throw new ApiError("请重新核对设备、归属版本和解除原因。", 409);
  const path = assignmentPath(item);
  const saved = await jsonRequest<(Asset & { plantAssignmentChange: AssignmentChange }) | null>(role, path, signal, {
    method: "PUT",
    body: { action: "release", version, expected, confirmed: true, reason },
  });
  if (
    !saved ||
    !matchesDestination(saved, expected) ||
    !matchesRelease(saved.plantAssignmentChange, item, expected, reason)
  )
    throw new ApiError("解除回执与设备、原归属或确认内容不符，请刷新核对。", 409);
  const history = await jsonRequest<AssignmentChange[]>(role, `${path}/history`, signal);
  if (
    !matchesHistory(history, saved) ||
    !matchesRelease(history[0], item, expected, reason) ||
    history[0].at !== saved.plantAssignmentChange.at ||
    !matchesHistory(history.slice(1), item)
  )
    throw new ApiError("解除回执与归属历史未能核对。", 409);
  return expected;
}
