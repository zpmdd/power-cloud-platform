import type { Role } from "@/lib/power";

import { pages } from "../_components/workspace/navigation";
import { ancestry, type Directory, same } from "./organization";

export type TrialOrganization = Pick<Directory, "stationId" | "version" | "departments" | "users">;
type Settings = { enabled: boolean; role: Role; stations: string[]; hiddenPages?: string[] };
type Link = { profileId: string | null; departmentIds: string[] };
type Account = Settings & { actorId: string; version: number };
type Binding = Link & { version: number };
export type TrialEntry = Account & {
  binding: Binding;
  profileEnabled: boolean | null;
  sourceIds: string[];
  effectiveStations: string[];
};
export type TrialList = {
  available: true;
  actorId: string;
  stationId: string;
  organizationVersion: number;
  menuPageIds?: string[];
  accounts: TrialEntry[];
};
export type TrialHistory = {
  actorId: string;
  accounts: (Account & { changedAt: string | null })[];
  bindings: (Binding & { changedAt: string | null; organizationVersion: number })[];
};
export type TrialDraft = (Settings & { kind: "accounts" }) | (Link & { kind: "bindings" });
export type TrialChange = {
  path: string;
  body: Record<string, unknown>;
  expected: TrialEntry;
  menuPageIds?: string[];
};

export const trialRoot = "/trial-access";
const menuTitles = new Map(
  pages.filter(({ id }) => id !== "energy" && id !== "organization").map(({ id, title }) => [id, title]),
);

export function menuNames(ids: string[] = []) {
  return ids.map((id) => menuTitles.get(id)).join("、") || "无";
}

function validMenuIds(ids: string[] = []) {
  return Array.isArray(ids) && ids.every((id) => menuTitles.has(id)) && new Set(ids).size === ids.length;
}

function validHiddenPages(ids: string[] = [], available: string[] = []) {
  return (
    Array.isArray(ids) &&
    equalIds(
      ids,
      available.filter((id) => ids.includes(id)),
    )
  );
}

export function sameMenus(left: string[] = [], right: string[] = []) {
  return equalIds(left, right);
}
const actor = (id: string | undefined): id is string => typeof id === "string" && /^[0-9a-f]{32}$/.test(id);
const version = (value: number) => Number.isSafeInteger(value) && value >= 1;
const localId = (id: string) => typeof id === "string" && id.startsWith("S1-") && id.length > 3;

export function trialPath(local: boolean, role: Role, station: string, actorId?: string) {
  return local && role === "operator" && station === "S1" && actor(actorId) ? trialRoot : null;
}

export function roleStations(role: Role, previous: string[]) {
  return role === "manager" ? previous : ["S1"];
}

function validSettings({ enabled, role, stations }: Settings) {
  return (
    typeof enabled === "boolean" &&
    ["operator", "reviewer", "manager"].includes(role) &&
    Array.isArray(stations) &&
    stations.length > 0 &&
    stations.length <= 2 &&
    equalIds(
      stations,
      (role === "manager" ? ["S1", "S2"] : ["S1"]).filter((id) => stations.includes(id)),
    )
  );
}

function equalIds(a: string[], b: string[]) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((id, i) => id === b[i]);
}

function validLink({ profileId, departmentIds }: Link) {
  return (
    Array.isArray(departmentIds) &&
    departmentIds.every(localId) &&
    new Set(departmentIds).size === departmentIds.length &&
    (profileId === null ? departmentIds.length === 0 : localId(profileId))
  );
}

// 主职、兼职分别从有效部门向上找来源。停用的归属不贡献来源，共同上级只计一次。
function project(data: TrialOrganization, account: Account, binding: Binding): TrialEntry {
  const user = data.users.find((item) => item.id === binding.profileId);
  const profileEnabled = binding.profileId === null ? null : !!user?.enabled;
  const matched = new Set<string>();
  if (user?.enabled) {
    const active = new Set(data.departments.filter((dept) => dept.enabled).map((dept) => dept.id));
    for (const id of [user.primaryDepartmentId, ...user.otherDepartmentIds]) {
      const dept = data.departments.find((item) => item.id === id);
      if (!dept?.enabled) continue;
      for (const source of [id, ...ancestry(data.departments, dept)]) {
        if (active.has(source) && binding.departmentIds.includes(source)) matched.add(source);
      }
    }
  }
  const sourceIds = [...matched].sort();
  const effectiveStations =
    account.enabled && profileEnabled !== false
      ? account.stations.filter((id) => id !== "S1" || profileEnabled === null || sourceIds.length > 0)
      : [];
  return { ...account, binding, profileEnabled, sourceIds, effectiveStations };
}

function sameAccount(row: Account, expected: Account) {
  return (
    row.actorId === expected.actorId &&
    row.version === expected.version &&
    row.enabled === expected.enabled &&
    row.role === expected.role &&
    sameMenus(row.hiddenPages, expected.hiddenPages) &&
    equalIds(row.stations, expected.stations)
  );
}
function sameBinding(row: Binding, expected: Binding) {
  return (
    row.version === expected.version &&
    row.profileId === expected.profileId &&
    equalIds(row.departmentIds, expected.departmentIds)
  );
}

export function matchesTrial(row: TrialEntry | undefined | null, expected: TrialEntry) {
  return (
    !!row?.binding &&
    sameAccount(row, expected) &&
    sameBinding(row.binding, expected.binding) &&
    row.profileEnabled === expected.profileEnabled &&
    equalIds(row.sourceIds, expected.sourceIds) &&
    equalIds(row.effectiveStations, expected.effectiveStations)
  );
}

export function validTrial(
  list: TrialList | undefined | null,
  actorId: string,
  data: TrialOrganization,
): list is TrialList {
  if (
    !actor(actorId) ||
    list?.available !== true ||
    list.actorId !== actorId ||
    list.stationId !== "S1" ||
    data.stationId !== list.stationId ||
    !version(data.version) ||
    data.version !== list.organizationVersion ||
    !validMenuIds(list.menuPageIds) ||
    !Array.isArray(list.accounts)
  )
    return false;
  const actors = new Set([actorId]);
  const linked = new Set<string>();
  return list.accounts.every((item: TrialEntry | null) => {
    if (
      !item?.binding ||
      !actor(item.actorId) ||
      actors.has(item.actorId) ||
      !version(item.version) ||
      !validHiddenPages(item.hiddenPages, list.menuPageIds) ||
      !validSettings(item)
    )
      return false;
    actors.add(item.actorId);
    const link = item.binding;
    if (!validLink(link) || !(version(link.version) || (link.version === 0 && link.profileId === null))) return false;
    if (link.profileId !== null) {
      if (linked.has(link.profileId) || !data.users.some((u) => u.id === link.profileId)) return false;
      linked.add(link.profileId);
    }
    return (
      link.departmentIds.every((id) => data.departments.some((d) => d.id === id)) &&
      matchesTrial(item, project(data, item, link))
    );
  });
}

export function trialDraft(row: TrialEntry, kind: TrialDraft["kind"]): TrialDraft {
  if (kind === "bindings") return { kind, profileId: row.binding.profileId, departmentIds: row.binding.departmentIds };
  return { kind, enabled: row.enabled, role: row.role, stations: row.stations, hiddenPages: row.hiddenPages ?? [] };
}

export function trialChange(
  data: TrialOrganization,
  list: TrialList,
  row: TrialEntry,
  draft: TrialDraft,
): TrialChange | string | null {
  if (
    !validTrial(list, list.actorId, data) ||
    !matchesTrial(
      list.accounts.find((a) => a.actorId === row.actorId),
      row,
    )
  )
    return "账号、组织或关联版本已变化，请重新加载。";
  const path = [trialRoot, draft.kind, row.actorId].join("/");
  if (draft.kind === "accounts") {
    const { enabled, role, stations, hiddenPages: selected = row.hiddenPages ?? [] } = draft;
    if (!validSettings(draft)) return "请按岗位选择至少一个允许的基本站点。";
    const available = list.menuPageIds ?? [];
    if (!Array.isArray(selected) || !selected.every((id) => available.includes(id)))
      return "菜单选项已变化，请重新加载。";
    // 按服务提供的次序去重。省略沿用原值，明确提交空数组才清空。
    const hiddenPages = available.filter((id) => selected.includes(id));
    const changed = !sameMenus(row.hiddenPages, hiddenPages);
    if (row.enabled === enabled && row.role === role && equalIds(row.stations, stations) && !changed) return null;
    const body = { version: row.version, enabled, role, stations, ...(changed && { hiddenPages }) };
    return {
      path,
      body,
      expected: project(data, { ...row, ...body, version: row.version + 1 }, row.binding),
      ...(changed && { menuPageIds: available }),
    };
  }
  const { profileId, departmentIds } = draft;
  const prior = row.binding;
  if (!validLink(draft) || (profileId !== null && !data.users.some((u) => u.id === profileId)))
    return "请选择一站人员档案和部门。";
  if (profileId === prior.profileId && same(prior.departmentIds, departmentIds)) return null;
  if (profileId !== null && list.accounts.some((a) => a.actorId !== row.actorId && a.binding.profileId === profileId))
    return "该档案已关联其他账号。";
  if (departmentIds.some((id) => !data.departments.some((d) => d.id === id && d.enabled)))
    return "请移除已停用的部门。";
  const link = { version: prior.version, profileId, departmentIds: [...departmentIds].sort() };
  const body = { ...link, accountVersion: row.version, organizationVersion: data.version };
  return { path, body, expected: project(data, row, { ...link, version: prior.version + 1 }) };
}

function dated(row: { changedAt: string | null; version: number }) {
  return (
    (row.version === 1 && row.changedAt === null) ||
    (typeof row.changedAt === "string" && Number.isFinite(Date.parse(row.changedAt)))
  );
}

export function validTrialHistory(
  history: TrialHistory | null | undefined,
  row: TrialEntry,
  organizationVersion: number,
  menuPageIds?: string[],
): history is TrialHistory {
  return (
    history?.actorId === row.actorId &&
    validMenuIds(menuPageIds) &&
    Array.isArray(history.accounts) &&
    history.accounts.length === row.version &&
    history.accounts.every(
      (item: TrialHistory["accounts"][number] | null, i) =>
        item?.actorId === row.actorId &&
        item.version === row.version - i &&
        validSettings(item) &&
        validHiddenPages(item.hiddenPages, menuPageIds) &&
        dated(item),
    ) &&
    sameAccount(history.accounts[0], row) &&
    Array.isArray(history.bindings) &&
    history.bindings.length === row.binding.version &&
    history.bindings.every(
      (item: TrialHistory["bindings"][number] | null, i) =>
        item?.version === row.binding.version - i &&
        validLink(item) &&
        version(item.organizationVersion) &&
        item.organizationVersion <= organizationVersion &&
        dated(item),
    ) &&
    (!history.bindings.length || sameBinding(history.bindings[0], row.binding))
  );
}
