import { same } from "./organization";

export type DraftScope = {
  stationId: string;
  departmentId: string;
  organizationVersion: number;
  candidateStationIds: string[];
};

type Selection = { coveredStationIds: string[]; stationIds: string[] };
export type StationDraft = DraftScope & {
  fictional: true;
  applied: false;
  version: number;
  savedAt: string | null;
  partial: boolean;
  draft: Selection | null;
};

function distinctIds(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((id) => typeof id === "string" && id.trim()) &&
    new Set(value).size === value.length
  );
}

// 只接受当前目录、当前部门和完整候选集。未读或缺字段不能视为无存档。
export function readStationDraft(value: unknown, scope: DraftScope): StationDraft | undefined {
  const row = value as StationDraft | null;
  if (
    !row ||
    row.stationId !== scope.stationId ||
    row.departmentId !== scope.departmentId ||
    row.fictional !== true ||
    row.applied !== false ||
    row.organizationVersion !== scope.organizationVersion ||
    !Number.isSafeInteger(row.organizationVersion) ||
    row.organizationVersion < 1 ||
    !distinctIds(row.candidateStationIds) ||
    !same(row.candidateStationIds, scope.candidateStationIds) ||
    !row.candidateStationIds.includes(scope.stationId) ||
    typeof row.partial !== "boolean" ||
    !Number.isSafeInteger(row.version) ||
    row.version < 0
  )
    return;
  if (row.version === 0) return row.savedAt === null && !row.partial && row.draft === null ? row : undefined;

  const saved = row.draft;
  if (
    typeof row.savedAt !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?\+08:00$/.test(row.savedAt) ||
    !Number.isFinite(Date.parse(row.savedAt)) ||
    !saved ||
    !distinctIds(saved.coveredStationIds) ||
    !distinctIds(saved.stationIds) ||
    (!row.partial && !saved.coveredStationIds.length) ||
    !saved.coveredStationIds.every((id) => row.candidateStationIds.includes(id)) ||
    !saved.stationIds.every((id) => saved.coveredStationIds.includes(id))
  )
    return;
  return row;
}

export function savedChoice(row: StationDraft, id: string) {
  if (!row.draft) return "无记录";
  if (!row.draft.coveredStationIds.includes(id)) return "上版未提供";
  return row.draft.stationIds.includes(id) ? "已存选中" : "已存未选";
}

export function savedRange(row: StationDraft) {
  if (!row.draft) return "无记录 · 尚未保存";
  const { coveredStationIds, stationIds } = row.draft;
  if (row.partial) return `仅可核对部分站点 · 可见已选 ${stationIds.length} 站`;
  const summary = stationIds.length ? `已选 ${stationIds.length} 站` : "已保存为空";
  return `已覆盖 ${coveredStationIds.length} 站 · ${summary}`;
}

export function toggleMatches(selected: string[], matches: string[]) {
  const ids = new Set(selected);
  const remove = matches.every((id) => ids.has(id));
  for (const id of matches) {
    if (remove) ids.delete(id);
    else ids.add(id);
  }
  return [...ids];
}

// 搜索命中行仅控制勾选。每次确认都要明确覆盖全部候选，包括上版未提供的站。
export function stationDraftInput(row: StationDraft, selected: string[]) {
  if (row.partial || !distinctIds(selected) || !selected.every((id) => row.candidateStationIds.includes(id))) return;
  if (row.draft && same(row.draft.coveredStationIds, row.candidateStationIds) && same(row.draft.stationIds, selected))
    return;
  return {
    organizationVersion: row.organizationVersion,
    version: row.version,
    coveredStationIds: row.candidateStationIds,
    stationIds: row.candidateStationIds.filter((id) => selected.includes(id)),
  };
}

export type StationDraftInput = NonNullable<ReturnType<typeof stationDraftInput>>;

export function matchesSelection(row: StationDraft, input: Selection) {
  return (
    !row.partial &&
    !!row.draft &&
    same(row.draft.coveredStationIds, input.coveredStationIds) &&
    same(row.draft.stationIds, input.stationIds)
  );
}

export function stationReceipt(value: unknown, scope: DraftScope, input: StationDraftInput) {
  const row = readStationDraft(value, scope);
  return row && row.version === input.version + 1 && matchesSelection(row, input) ? row : undefined;
}

// 回执确认本次内容，重读确认现存内容。后续版本不能充当本次写入的回执。
export function verifiedReadback(receipt: StationDraft, latest: StationDraft) {
  if (!receipt.draft || latest.partial || !latest.draft) return false;
  return (
    latest.version > receipt.version ||
    (latest.version === receipt.version &&
      latest.savedAt === receipt.savedAt &&
      matchesSelection(latest, receipt.draft))
  );
}
