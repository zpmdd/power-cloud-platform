import type { Role, Station } from "@/lib/power";

import { belongsToSite, parameterKeys, type SiteProfile, type StationParameters } from "./profile";

export type TrialProfile = SiteProfile & { trial: true; projectId: string };
type TrialDraft = { name: string; capacity: string; projectMode: string };
type TrialFields = { name: string; capacityMW: number; projectMode: "shared" | "own" };
export type TrialRequest = TrialFields & { requestId: string };

export function trialAccess(local: boolean, stationId: string, role: Role) {
  if (local || stationId !== "S1") return "hidden";
  return role === "operator" ? "edit" : "read";
}

export function profileAccess(local: boolean, stationId: string, role: Role, site: SiteProfile, manageTrial: boolean) {
  if (manageTrial) return site.trial && trialAccess(local, stationId, role) === "edit" ? "full" : "read";
  if (role !== "operator") return "read";
  if (!site.trial) return "full";
  return !local && site.status === "active" ? "details" : "read";
}

function validName(name: string) {
  return name.length > 0 && Array.from(name).length <= 36 && !name.includes("虚构") && !/[\p{Cc}\p{Cs}]/u.test(name);
}

function validCapacity(mw: number) {
  return Number.isFinite(mw) && mw > 0 && mw <= 10000 && Number(mw.toFixed(3)) === mw;
}

const prefix = "测试站·";
const suffix = "（虚构）";
const trialName = (name: string) => `${prefix}${name}${suffix}`;

export function trialFields(draft: TrialDraft, catalog: TrialProfile[]): TrialFields | string {
  const { projectMode } = draft;
  const name = draft.name.trim();
  if (!validName(name)) return "请填写 1 至 36 字的单行站名，系统会自动添加虚构标识。";
  if (catalog.some((site) => site.name === trialName(name))) return "该名称已被使用，请核对已启用和已停用的测试站。";
  const capacityMW = Number(draft.capacity);
  if (!/^\d+(?:\.\d{1,3})?$/.test(draft.capacity.trim()) || !validCapacity(capacityMW))
    return "装机容量须大于 0 且不超过 10000 MW，最多三位小数。";
  if (projectMode !== "shared" && projectMode !== "own") return "请选择测试站的项目部。";
  return { name, capacityMW, projectMode };
}

// 回执丢失后只能用同一请求号和同一组原始字段再次核对。
export function trialRequest(fields: TrialFields, pending?: TrialRequest): TrialRequest {
  return pending ?? { ...fields, requestId: crypto.randomUUID() };
}

const trialId = /^T[0-9a-f]{12}$/;

function isTrialProfile(value: unknown): value is TrialProfile {
  if (!value || typeof value !== "object") return false;
  const site = value as TrialProfile;
  return (
    site.trial === true &&
    typeof site.stationId === "string" &&
    trialId.test(site.stationId) &&
    typeof site.name === "string" &&
    site.name.startsWith(prefix) &&
    site.name.endsWith(suffix) &&
    validName(site.name.slice(prefix.length, -suffix.length)) &&
    validCapacity(site.capacityMW) &&
    (site.projectId === "PROJECT-S1" || site.projectId === `PROJECT-${site.stationId}`) &&
    Number.isSafeInteger(site.deviceCount) &&
    site.deviceCount >= 0 &&
    Number.isSafeInteger(site.version) &&
    site.version >= 1 &&
    (site.status === "active" || (site.version > 1 && site.status === "inactive")) &&
    site.role === "operator" &&
    [
      site.project,
      site.owner,
      site.ownerAlias,
      site.description,
      site.energyType,
      site.constructionDate,
      site.gridDate,
      site.operationDate,
      site.at,
    ].every((text) => typeof text === "string" && text.trim())
  );
}

export function trialStation(site: Station) {
  return ("trial" in site && site.trial === true) || trialId.test(site.id);
}

export function authorizedProfile(site: Station, profile: SiteProfile) {
  if (!belongsToSite(site, profile)) return false;
  if (!trialStation(site)) return !profile.trial;
  return "trial" in site && site.trial === true && isTrialProfile(profile) && profile.status === "active";
}

function validCatalog(value: unknown): value is TrialProfile[] {
  return (
    Array.isArray(value) &&
    value.every(isTrialProfile) &&
    new Set(value.map((profile) => profile.stationId)).size === value.length &&
    new Set(value.map((profile) => profile.name)).size === value.length
  );
}

// 试验台含停用站，工作台只含启用站。两个清单若已不同步，先重读授权，不能沿用旧清单写入。
export function trialCatalog(value: unknown, stations: Station[]) {
  if (!validCatalog(value)) return;
  const byId = new Map(value.map((profile) => [profile.stationId, profile]));
  const active = stations.filter(trialStation);
  if (
    new Set(active.map((site) => site.id)).size !== active.length ||
    active.length !== value.filter((profile) => profile.status === "active").length
  )
    return;
  for (const site of active) {
    const profile = byId.get(site.id);
    if (!profile || !authorizedProfile(site, profile)) return;
  }
  return value;
}

export function createdTrial(
  value: unknown,
  request: TrialRequest,
  catalog: TrialProfile[],
  retry: boolean,
): value is TrialProfile {
  // 原请求重试返回该站当前版本，期间可能已修改或停用。
  return (
    isTrialProfile(value) &&
    (!("requestId" in value) || value.requestId === request.requestId) &&
    (retry || value.version === 1) &&
    !catalog.some((site) => site.stationId === value.stationId) &&
    value.name === trialName(request.name) &&
    value.capacityMW === request.capacityMW &&
    value.projectId === (request.projectMode === "shared" ? "PROJECT-S1" : `PROJECT-${value.stationId}`)
  );
}

// 建站回执没有请求号。按返回站号重读，防止把另一条格式完整的回执当作新站。
export function confirmedTrial(receipt: TrialProfile, value: unknown) {
  if (!validCatalog(value)) return;
  const current = value.find((site) => site.stationId === receipt.stationId);
  if (
    !current ||
    current.name !== receipt.name ||
    current.capacityMW !== receipt.capacityMW ||
    current.projectId !== receipt.projectId ||
    current.project !== receipt.project ||
    current.version < receipt.version
  )
    return;
  if (
    current.version === receipt.version &&
    (current.status !== receipt.status ||
      current.ownerAlias !== receipt.ownerAlias ||
      current.description !== receipt.description)
  )
    return;
  return current;
}

export function savedProfile(
  profile: SiteProfile,
  body: { version: number; status: string; ownerAlias: string; description: string } & Partial<StationParameters>,
  next: SiteProfile,
) {
  return (
    belongsToSite({ ...profile, id: profile.stationId }, next) &&
    (profile.trial
      ? isTrialProfile(next) && next.projectId === profile.projectId && next.project === profile.project
      : !next.trial) &&
    next.version === body.version + 1 &&
    next.ownerAlias === body.ownerAlias &&
    next.description === body.description &&
    parameterKeys.every((key) => !(key in body) || next[key] === body[key]) &&
    next.status === body.status
  );
}
