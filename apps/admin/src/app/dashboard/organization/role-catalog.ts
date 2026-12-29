import { type Directory, type DirectoryReceipt, type ProfileRole, scopes } from "./organization";

export function roleScope(row: ProfileRole) {
  return row.catalogOnly === true && row.scope === "CUSTOM" && !row.departmentIds.length ? "未配置" : scopes[row.scope];
}

export function validRoleName(name: string) {
  return !!name && [...name].length <= 24 && !/[\p{C}\p{Z}]/u.test(name.replaceAll(" ", ""));
}

// 只核对服务给出的首版编号，不根据当前名称、字符或编号推断旧档来源。
export function initialRole(row: ProfileRole, stationId: string, version: number) {
  return (
    row.catalogOnly === true &&
    row.id === `${stationId}-RV${version}` &&
    typeof row.name === "string" &&
    row.name === row.name.trim() &&
    validRoleName(row.name) &&
    typeof row.code === "string" &&
    /^[A-Z][A-Z0-9_-]{0,31}$/.test(row.code) &&
    typeof row.createdAt === "string" &&
    Number.isFinite(Date.parse(row.createdAt)) &&
    row.displayOrder === null &&
    row.scope === "CUSTOM" &&
    row.assignable === false &&
    Array.isArray(row.departmentIds) &&
    !row.departmentIds.length &&
    Array.isArray(row.permissions) &&
    !row.permissions.length
  );
}

export function matchesNewRole(
  data: Directory,
  next: DirectoryReceipt,
  name: string,
  code: string,
  history?: ProfileRole,
) {
  if (!next || !Array.isArray(next.roles) || !next.preview) return false;
  const id = history?.id ?? next.createdRoleId;
  const byId = new Map(next.roles.map((entry) => [entry.id, entry]));
  const row = id && byId.get(id);
  return (
    next.stationId === data.stationId &&
    next.applied === false &&
    next.version === data.version + 1 &&
    next.fictional === true &&
    next.roleCreation === true &&
    next.preview.version === next.version &&
    "stationId" in next.preview &&
    next.preview.stationId === data.stationId &&
    "applied" in next.preview &&
    next.preview.applied === false &&
    Array.isArray(next.preview.users) &&
    Array.isArray(next.users) &&
    Array.isArray(next.departments) &&
    Array.isArray(next.menus) &&
    next.roles.length === data.roles.length + 1 &&
    !!row &&
    (!history || (next.createdRoleId === undefined && row.createdAt === history.createdAt)) &&
    !data.roles.some((entry) => entry.id === id) &&
    byId.size === next.roles.length &&
    data.roles.every((prior) => byId.has(prior.id)) &&
    row.name === name &&
    row.code === code &&
    initialRole(row, data.stationId, data.version + 1)
  );
}
