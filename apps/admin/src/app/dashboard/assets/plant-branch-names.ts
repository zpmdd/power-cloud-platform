import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { classText } from "./class-catalog";
import { memberPath, type PlantNode, type TargetDraft, targetKey } from "./plant-nodes";

export type BranchName = {
  stationId: string;
  id: string;
  path: TargetDraft;
  originalName: string;
  displayName: string;
  previousDisplayName: string | null;
  version: number;
  reason: string | null;
  role: "operator" | null;
  at: string | null;
};

export function branchNamesPath(station: string, path?: TargetDraft) {
  const base = stationPath(station, "assets/plant-branch-names");
  return path ? `${base}?${new URLSearchParams({ view: "history", ...path })}` : base;
}

function samePath(a: TargetDraft, b: TargetDraft) {
  return !!a && Object.keys(a).length === Object.keys(b).length && targetKey(a) === targetKey(b);
}

function validRevision(row: BranchName) {
  return (
    Number.isSafeInteger(row.version) &&
    row.version > 0 &&
    classText(row.displayName, 40) &&
    !!row.previousDisplayName &&
    row.previousDisplayName !== row.displayName &&
    row.role === "operator" &&
    !!row.reason &&
    classText(row.reason, 200) &&
    typeof row.at === "string" &&
    Number.isFinite(Date.parse(row.at))
  );
}

// 只核对整站归属生成的原路径。显示名不参与树键、排序或成员计算。
export function branchNames(station: string, nodes: PlantNode[], rows: (BranchName | null)[]) {
  if (!Array.isArray(rows)) return;
  const branches = new Map<string, PlantNode>();
  function collect(node: PlantNode) {
    if (memberPath(node)) branches.set(node.key, node);
    node.children.forEach(collect);
  }
  nodes.forEach(collect);
  if (branches.size !== rows.length) return;
  const result = new Map<string, BranchName>();
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row?.path || row.stationId !== station || typeof row.id !== "string" || !row.id.trim() || ids.has(row.id))
      return;
    const key = targetKey(row.path);
    const node = branches.get(key);
    if (
      !node?.preset ||
      node.areaId !== station ||
      row.originalName !== node.name ||
      !samePath(row.path, node.preset) ||
      result.has(key)
    )
      return;
    if (row.version === 0) {
      if (
        row.displayName !== node.name ||
        row.previousDisplayName !== null ||
        row.reason !== null ||
        row.role !== null ||
        row.at !== null
      )
        return;
    } else if (!validRevision(row)) return;
    result.set(key, row);
    ids.add(row.id);
  }
  return result;
}

function sameBranch(row: BranchName | null, current: BranchName) {
  return (
    row?.stationId === current.stationId &&
    row.id === current.id &&
    row.originalName === current.originalName &&
    samePath(row.path, current.path)
  );
}

function sameRevision(row: BranchName | undefined, current: BranchName) {
  return (
    !!row &&
    sameBranch(row, current) &&
    row.version === current.version &&
    row.displayName === current.displayName &&
    row.previousDisplayName === current.previousDisplayName &&
    row.reason === current.reason &&
    row.role === current.role &&
    row.at === current.at
  );
}

export function matchesBranchHistory(rows: BranchName[], current: BranchName) {
  return (
    Array.isArray(rows) &&
    rows.length === current.version &&
    (!rows.length || sameRevision(rows[0], current)) &&
    rows.every(
      (row, index) =>
        sameBranch(row, current) &&
        validRevision(row) &&
        row.version === current.version - index &&
        row.previousDisplayName === (rows.at(index + 1)?.displayName ?? current.originalName),
    )
  );
}

export function matchesBranchChange(row: BranchName, current: BranchName, displayName: string, reason: string) {
  return (
    sameBranch(row, current) &&
    validRevision(row) &&
    row.version === current.version + 1 &&
    row.previousDisplayName === current.displayName &&
    row.displayName === displayName &&
    row.reason === reason
  );
}

export async function saveBranchName(
  role: Role,
  nodes: PlantNode[],
  current: BranchName,
  displayName: string,
  reason: string,
  signal: AbortSignal,
) {
  const { stationId, id, path, version } = current;
  const url = branchNamesPath(stationId);
  const saved = await jsonRequest<BranchName>(role, url, signal, {
    method: "PUT",
    body: { id, path, version, displayName, reason, confirmed: true },
  });
  if (!matchesBranchChange(saved, current, displayName, reason))
    throw new ApiError("显示名回执与确认内容不一致。", 409);
  const history = await jsonRequest<BranchName[]>(role, branchNamesPath(stationId, path), signal);
  const rows = await jsonRequest<BranchName[]>(role, url, signal);
  if (
    !matchesBranchHistory(history, saved) ||
    !matchesBranchHistory(history.slice(1), current) ||
    !sameRevision(branchNames(stationId, nodes, rows)?.get(targetKey(path)), saved)
  )
    throw new ApiError("原路径历次记录与本站显示名清单未能核对。", 409);
  return rows;
}
