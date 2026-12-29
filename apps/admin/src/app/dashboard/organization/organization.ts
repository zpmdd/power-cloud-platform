import type { Role } from "@/lib/power";

export type Named = { id: string; name: string };
type TreeItem = Named & { parentId: string | null };
export type Department = TreeItem & { code: string; kind: string; enabled: boolean; sort?: number | null };
export type Profile = Named & {
  enabled: boolean;
  primaryDepartmentId: string;
  otherDepartmentIds: string[];
  roleIds: string[];
};
export const scopes = { ALL: "全部", SUBTREE: "本级及以下", SELF: "本级", CUSTOM: "自定义" };
export type ProfileRole = Named & {
  code: string;
  catalogOnly?: boolean;
  displayOrder?: number | null;
  scope: keyof typeof scopes;
  departmentIds: string[];
  assignable: boolean;
  createdAt: string;
  permissions: string[];
};
export type Menu = TreeItem & { sort: number; component: string | null; actions: Record<string, string> };
export type Plan = { departmentIds: string[]; roleIds: string[]; userIds: string[] };
export type Access = { sourceIds: string[]; roleIds: string[]; permissions: string[]; reason: string };
export const changes = { added: "拟新增", removed: "拟移除", changed: "动作调整", unchanged: "无变化" };
export type Impact = {
  userId: string;
  before: Access;
  after: Access;
  pending: boolean;
  change: keyof typeof changes;
  addedPermissions: string[];
  removedPermissions: string[];
};
export type DepartmentPreview = {
  stationId: string;
  version: number;
  applied: false;
  created: boolean;
  departmentId: string;
  before: Department | null;
  after: Department;
  users: Impact[];
};
export type Preview = {
  version: number;
  counts: Record<keyof typeof changes, number>;
  users: Impact[];
  departmentSources: Record<string, string[]>;
};
export type ArchiveGroup = "departments" | "roles";
export type ArchiveStatus = { id: string; archived: boolean; lastVersion: number | null; blockedBy: string[] };
export type Directory = {
  version: number;
  stationId: string;
  fictional?: boolean;
  roleCreation?: boolean;
  departmentEditing?: boolean;
  departmentSorting?: boolean;
  departmentCreatedAt?: Record<string, string>;
  profileCreatedAt?: Record<string, string>;
  menuLayoutEditing?: boolean;
  stationDrafts?: boolean;
  catalogArchive?: { supported: true } & Record<ArchiveGroup, ArchiveStatus[]>;
  ownerDepartmentId: string;
  departments: Department[];
  users: Profile[];
  roles: ProfileRole[];
  menus: Menu[];
  loginActions?: Partial<Record<Role, string[]>>;
  loginGuide?: {
    version: number;
    productionPlans: Partial<Record<Role, Record<string, string>>>;
    dispatchImportAction: string;
  };
  baseline: Plan;
  draft: Plan | null;
  savedAt: string | null;
  preview: Preview;
};
export type DirectoryReceipt = Directory & { applied: boolean; createdRoleId?: string };
export type EditorProps = { data: Directory; save: (data: Directory) => void; refresh: () => void; readOnly?: boolean };

// 在完整目录内判重，避免筛选、停用或改选主部门后，剩下的同名选项突然失去编号。
export function choiceName(list: Named[], item: Named) {
  const visible = (value: string) => value.normalize("NFC").trim().replace(/ +/g, " ");
  const label = visible(item.name);
  return list.some((other) => other.id !== item.id && visible(other.name) === label)
    ? `${item.name}（${item.id}）`
    : item.name;
}

export function names(list: Named[], ids: string[]) {
  return (
    list
      .filter((item) => ids.includes(item.id))
      .map((item) => choiceName(list, item))
      .join("、") || "—"
  );
}

export function toggle(items: string[], id: string) {
  return items.includes(id) ? items.filter((item) => item !== id) : [...items, id];
}

export function same(a: string[], b: string[]) {
  return a.length === b.length && a.every((id) => b.includes(id));
}

export function ancestry(list: TreeItem[], item: TreeItem): string[] {
  const parents: string[] = [];
  const seen = new Set([item.id]);
  let current = item;
  while (current.parentId !== null) {
    const parent = list.find((node) => node.id === current.parentId);
    if (!parent || seen.has(parent.id)) break;
    seen.add(parent.id);
    parents.push(parent.id);
    current = parent;
  }
  return parents.reverse();
}

export function members(data: Pick<Directory, "departments" | "users">, departmentId: string) {
  const ids = data.departments
    .filter((d) => d.id === departmentId || ancestry(data.departments, d).includes(departmentId))
    .map((d) => d.id);
  return data.users.filter((u) => [u.primaryDepartmentId, ...u.otherDepartmentIds].some((id) => ids.includes(id)));
}

export function actionNames(data: Directory, codes: string[]) {
  const actions = Object.fromEntries(data.menus.flatMap((m) => Object.entries(m.actions)));
  return codes.map((code) => actions[code] ?? code).join("、") || "无";
}
