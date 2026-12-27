import { isSnapshot } from "@/lib/api";
import type { Role } from "@/lib/power";

import {
  type GroupBasis,
  type GroupMember,
  type GroupProgress,
  type Original,
  progressLabels,
  type Report,
  statuses,
} from "./assessments";
import type { Group } from "./group-rows";

export type CurrentGroup = GroupBasis & {
  supportsVerifiedGroupProgress: boolean;
  sourceComplete: boolean;
  canChangeProgress: boolean;
  progressBlockReason: string | null;
};
export type ProgressReceipt = GroupProgress & Pick<GroupBasis, "stationId" | "month" | "groupId">;
export type ProgressHistory = Pick<
  GroupBasis,
  "stationId" | "month" | "groupId" | "progressVersion" | "groupProgress"
> & {
  historyComplete: boolean;
  history: {
    version: number;
    before: GroupProgress | null;
    after: GroupProgress;
    members: GroupMember[];
    source: "registration" | "group";
    role: Role;
    reason: string;
    at: string;
  }[];
};

// 有标识的原单须按未筛选的原月判断，不能从当前筛选行推断是新组。
export function newOriginalGroup(original: Original, month?: Pick<Report, "records" | "groupBases">) {
  if (!original.reference) return true;
  if (!month?.groupBases) return false;
  const matches = (item?: Original | GroupBasis) =>
    item?.unit === original.unit && item.reference === original.reference;
  return !Object.values(month.groupBases).some(matches) && !month.records.some((row) => matches(row.original));
}

export function listedGroup(group: Group, bases: Report["groupBases"]) {
  if (!group.original || !bases) return;
  const matches = Object.entries(bases).filter(
    ([key, basis]) =>
      isSnapshot(key) &&
      key === basis.groupId &&
      basis.stationId === group.site.id &&
      basis.month === group.month &&
      basis.unit === group.unit &&
      basis.reference === (group.reference ?? null) &&
      Array.isArray(basis.members) &&
      (group.reference ||
        (basis.members.length === 1 && group.items.some((row) => row.id === basis.members[0].recordId))),
  );
  if (matches.length === 1) return matches[0][1];
}

export function sameGroup(a: GroupBasis, b: GroupBasis) {
  return (
    a.stationId === b.stationId &&
    a.month === b.month &&
    a.groupId === b.groupId &&
    a.unit === b.unit &&
    a.reference === b.reference
  );
}

function sameProgress(a: GroupProgress | null, b: GroupProgress | null) {
  if (!a || !b) return a === b;
  return a.id === b.id && a.version === b.version && a.status === b.status && a.at === b.at;
}

function sameMembers(a: GroupMember[], b: GroupMember[]) {
  return (
    a.length === b.length &&
    a.every(
      ({ recordId, version, status }, i) =>
        recordId === b[i].recordId && version === b[i].version && status === b[i].status,
    )
  );
}

export function historyMatches(group: GroupBasis, history: ProgressHistory) {
  return (
    history.stationId === group.stationId &&
    history.groupId === group.groupId &&
    history.month === group.month &&
    history.progressVersion === group.progressVersion &&
    sameProgress(group.groupProgress, history.groupProgress) &&
    Array.isArray(history.history)
  );
}

export function progressBlock(group: Group, listed: GroupBasis, current: CurrentGroup) {
  const { members, groupProgress: state, progressVersion } = current;
  if (
    !sameGroup(listed, current) ||
    current.supportsVerifiedGroupProgress !== true ||
    current.sourceComplete !== true ||
    !Array.isArray(members) ||
    !members.length
  )
    return "当前原单组依据不完整，请逐笔核对。";
  if (group.items.length !== members.length || listed.members.length !== members.length)
    return "列表未覆盖当前全组，请刷新并核对全部成员。";
  const rows = new Map(group.items.map((row) => [row.id, row]));
  if (
    !sameMembers(listed.members, members) ||
    members.some(({ recordId, version, status }, i) => {
      const row = rows.get(recordId);
      return (
        !recordId ||
        (i > 0 && recordId <= members[i - 1].recordId) ||
        !Number.isSafeInteger(version) ||
        version < 1 ||
        !Object.hasOwn(statuses, status) ||
        row?.version !== version ||
        row.status !== status ||
        !sameProgress(row.groupProgress ?? null, state)
      );
    })
  )
    return "成员、版本或处理阶段已变化，请刷新核对。";
  if (
    listed.progressVersion !== progressVersion ||
    !sameProgress(listed.groupProgress, state) ||
    (state
      ? state.id !== current.groupId ||
        !state.at ||
        !Object.hasOwn(progressLabels, state.status) ||
        state.version !== progressVersion ||
        !Number.isSafeInteger(progressVersion) ||
        progressVersion < 1
      : state !== null || progressVersion !== 0)
  )
    return "整组进度或版本不符，请刷新核对。";
  if (current.progressBlockReason) return current.progressBlockReason;
  if (group.status === "mixed") return "本组逐笔阶段不同，请先逐笔核对。";
  if (current.canChangeProgress !== true) return "当前仅可查看整组进度。";
}

export function progressRequest(group: GroupBasis, groupStatus: string, reason: string, confirmed: boolean) {
  const { stationId, month, groupId, progressVersion, members } = group;
  return {
    stationId,
    month,
    groupId,
    progressVersion,
    members: members.map(({ recordId, version, status }) => ({ recordId, version, status })),
    groupStatus,
    reason: reason.trim(),
    confirmed,
  };
}

export function progressRecorded(
  previous: GroupBasis,
  request: ReturnType<typeof progressRequest>,
  saved: ProgressReceipt,
  current: CurrentGroup,
  history: ProgressHistory,
) {
  if (!historyMatches(current, history)) return false;
  const last = history.history.at(-1);
  return (
    saved.stationId === request.stationId &&
    saved.month === request.month &&
    saved.groupId === request.groupId &&
    saved.id === request.groupId &&
    saved.version === request.progressVersion + 1 &&
    saved.status === request.groupStatus &&
    !!saved.at &&
    sameGroup(previous, current) &&
    sameMembers(request.members, current.members) &&
    current.progressVersion === saved.version &&
    sameProgress(current.groupProgress, saved) &&
    last?.version === saved.version &&
    last.source === "group" &&
    last.role === "operator" &&
    last.at === saved.at &&
    last.reason === request.reason &&
    sameProgress(last.before, previous.groupProgress) &&
    sameProgress(last.after, saved) &&
    sameMembers(last.members, request.members)
  );
}
