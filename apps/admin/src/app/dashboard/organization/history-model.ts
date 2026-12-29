import type { Access, Department, DepartmentPreview, Impact, Plan, Profile, ProfileRole } from "./organization";
import { initialRole, roleScope } from "./role-catalog";

type Forecast = { userId: string; name: string; permissions: string[]; reason: string };
export type UserChange = {
  kind: "user";
  after: Profile;
  impact: Impact & { stationId: string; applied: boolean; version: number };
} & ({ created: true; before: (Profile & { exists: false }) | null } | { created?: false; before: Profile });
type RoleChange = { kind: "role"; after: ProfileRole } & (
  | { created: true; before: { id: string; exists: false; name: "未创建"; code?: ""; assignable?: false } | null }
  | { created?: false; before: ProfileRole }
);
export type Adjustment = {
  stationId: string;
  applied: boolean;
  version: number;
  at: string;
  subjectId: string | null;
  labels: Record<string, string>;
} & (
  | UserChange
  | { kind: "department"; created: boolean; before: Department | null; after: Department; impact: DepartmentPreview }
  | RoleChange
  | { kind: "draft"; before: Plan | null; after: Plan; forecast?: Forecast[] }
);
export const kinds = {
  user: "用户档案",
  created: "新增人员档案",
  revised: "修订人员档案",
  department: "部门调整",
  newDepartment: "新增部门",
  revisedDepartment: "修订部门",
  role: "角色信息",
  newRole: "新增目录角色",
  revisedRole: "修订角色",
  draft: "授权草案",
};
export const choices = Object.entries(kinds).map(([id, name]) => ({ id, name }));
export const legacyChoices = choices.filter(
  ({ id }) => !["department", "newDepartment", "revisedDepartment"].includes(id),
);

export function adjustmentType(entry: Adjustment) {
  if (entry.kind === "department") return entry.created ? "newDepartment" : "revisedDepartment";
  if (entry.kind === "role") return entry.created ? "newRole" : "revisedRole";
  if (entry.kind !== "user") return entry.kind;
  return entry.created ? "created" : "revised";
}

export function matches(entry: Adjustment, kind: string, q: string, exactId: boolean) {
  const type = adjustmentType(entry);
  if (kind !== "all" && kind !== entry.kind && kind !== type) return false;
  if (!q) return true;
  const ids = Object.keys(entry.labels);
  if (entry.subjectId) ids.push(entry.subjectId);
  if (entry.kind === "user") {
    for (const profile of [entry.before, entry.after]) {
      if (profile?.primaryDepartmentId) ids.push(profile.primaryDepartmentId, ...profile.otherDepartmentIds);
    }
  }
  if (exactId) return ids.some((id) => id.toLowerCase() === q);
  const values = [kinds[entry.kind], kinds[type], ...ids, ...Object.values(entry.labels)];
  if (entry.kind !== "draft") {
    values.push(entry.after.name);
    // 创建前的兼容占位不参与名称、字符检索。
    if (entry.kind === "department" || entry.kind === "role") {
      values.push(entry.after.code);
      if (!entry.created && entry.before) values.push(entry.before.name, entry.before.code);
    } else if (!entry.created) values.push(entry.before.name);
  }
  return values.some((value) => value.toLowerCase().includes(q));
}

function sameDepartment(item: Department | null, copy: Department | null, stationId: string) {
  if (!item || !copy) return false;
  return (
    item.id === copy.id &&
    typeof item.id === "string" &&
    item.id.startsWith(`${stationId}-`) &&
    typeof item.parentId === "string" &&
    item.parentId.startsWith(`${stationId}-`) &&
    item.parentId !== item.id &&
    item.parentId === copy.parentId &&
    typeof item.name === "string" &&
    item.name === copy.name &&
    typeof item.code === "string" &&
    item.code === copy.code &&
    typeof item.kind === "string" &&
    item.kind === copy.kind &&
    item.sort === copy.sort &&
    typeof item.enabled === "boolean" &&
    item.enabled === copy.enabled
  );
}

function validAccess(access: Access | undefined, stationId: string) {
  return (
    typeof access?.reason === "string" &&
    Array.isArray(access.permissions) &&
    access.permissions.every((code) => typeof code === "string") &&
    [access.sourceIds, access.roleIds].every(
      (ids) => Array.isArray(ids) && ids.every((id) => typeof id === "string" && id.startsWith(`${stationId}-`)),
    )
  );
}

export function validEntry(entry: Adjustment, stationId: string) {
  if (!entry || entry.stationId !== stationId || entry.applied !== false || !entry.labels || !entry.after) return false;
  if (
    !Number.isSafeInteger(entry.version) ||
    entry.version < 2 ||
    typeof entry.labels !== "object" ||
    Array.isArray(entry.labels) ||
    Object.values(entry.labels).some((name) => typeof name !== "string")
  )
    return false;
  if (entry.kind === "draft") return entry.subjectId === null;
  if (!entry.subjectId || entry.after.id !== entry.subjectId) return false;
  if (entry.kind === "role") {
    if (entry.created === true) {
      const { before, after } = entry;
      return (
        initialRole(after, stationId, entry.version) &&
        after.createdAt === entry.at &&
        (before === null ||
          (!!before && before.id === entry.subjectId && before.exists === false && before.name === "未创建"))
      );
    }
    return (
      (entry.created === undefined || entry.created === false) &&
      entry.before?.id === entry.subjectId &&
      !("exists" in entry.before && entry.before.exists === false)
    );
  }
  if (entry.kind === "department") {
    const { impact, subjectId, before, after, created } = entry;
    return (
      typeof created === "boolean" &&
      !!impact &&
      impact.stationId === stationId &&
      impact.applied === false &&
      impact.version + 1 === entry.version &&
      impact.created === created &&
      impact.departmentId === subjectId &&
      sameDepartment(after, impact.after, stationId) &&
      (created
        ? before === null && impact.before === null
        : before?.id === subjectId && sameDepartment(before, impact.before, stationId)) &&
      Array.isArray(impact.users) &&
      impact.users.every(
        (row) =>
          !!row &&
          typeof row.userId === "string" &&
          row.userId.startsWith(`${stationId}-`) &&
          validAccess(row.before, stationId) &&
          validAccess(row.after, stationId),
      ) &&
      new Set(impact.users.map((row) => row.userId)).size === impact.users.length
    );
  }
  if (
    entry.kind !== "user" ||
    !Array.isArray(entry.after.otherDepartmentIds) ||
    (!entry.created && !Array.isArray(entry.before?.otherDepartmentIds))
  )
    return false;
  const { impact, subjectId } = entry;
  if (
    !impact ||
    impact.stationId !== stationId ||
    impact.applied !== false ||
    impact.userId !== subjectId ||
    impact.version + 1 !== entry.version ||
    !impact.before ||
    !impact.after ||
    !Array.isArray(impact.before.permissions) ||
    !Array.isArray(impact.after.permissions)
  )
    return false;
  if (entry.created) {
    const previous = entry.before;
    return previous === null || (previous && previous.exists === false && previous.id === subjectId);
  }
  return entry.before?.id === subjectId && !("exists" in entry.before && entry.before.exists === false);
}

export function describe(entry: Adjustment) {
  const details: string[][] = [];
  function add(label: string, before: string, after: string) {
    if (before !== after) details.push([label, before, after]);
  }
  function references(ids: string[]) {
    return ids.map((id) => (entry.labels[id] ? `${entry.labels[id]}（${id}）` : id)).join("、") || "无";
  }
  const state = (value: boolean) => (value ? "启用" : "停用");
  if (entry.kind === "user") {
    const before = entry.created ? null : entry.before;
    const { after } = entry;
    // 旧记录未保存部门标签，不用今天的名称替换过去的名称。
    const departments = (ids: string[]) =>
      ids.map((id) => (entry.labels[id] ? references([id]) : `${id}（当时名称未记录）`)).join("、") || "无";
    add("姓名", before?.name ?? "", after.name);
    add("状态", before ? state(before.enabled) : "", state(after.enabled));
    add("主部门", before ? departments([before.primaryDepartmentId]) : "", departments([after.primaryDepartmentId]));
    add("兼职部门", before ? departments(before.otherDepartmentIds) : "", departments(after.otherDepartmentIds));
    add("档案角色", before ? references(before.roleIds) : "", references(after.roleIds));
  } else if (entry.kind === "department") {
    const { before, after } = entry;
    const parent = (d: Department) => (d.parentId ? references([d.parentId]) : "无");
    add("部门名称", before?.name ?? "", after.name);
    add("类别编码", before?.code ?? "", after.code);
    add("部门类型", before?.kind ?? "", after.kind);
    add("同级排序", String(before?.sort ?? ""), String(after.sort ?? ""));
    add("上级部门", before ? parent(before) : "", parent(after));
    add("状态", before ? state(before.enabled) : "", state(after.enabled));
  } else if (entry.kind === "role") {
    const before = entry.created ? null : entry.before;
    const { after } = entry;
    add("角色名称", before?.name ?? "", after.name);
    add("权限字符", before?.code ?? "", after.code);
    if (before) add("新分配", state(before.assignable), state(after.assignable));
    else {
      add("分配状态", "", after.assignable ? "允许新分配" : "停止新分配");
      add("数据范围", "", roleScope(after));
      add("菜单动作", "", references(after.permissions));
    }
  } else {
    const { before, after } = entry;
    add("直接授权部门", before ? references(before.departmentIds) : "未保存", references(after.departmentIds));
    add("候选角色", before ? references(before.roleIds) : "未保存", references(after.roleIds));
    add("个人提议", before ? references(before.userIds) : "未保存", references(after.userIds));
  }
  return details;
}
