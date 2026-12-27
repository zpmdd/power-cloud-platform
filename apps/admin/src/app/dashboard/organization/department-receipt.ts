import { type DepartmentForm, validTree } from "./department-model";
import { type Adjustment, validEntry } from "./history-model";
import {
  type Access,
  changes,
  type Department,
  type DepartmentPreview,
  type Directory,
  type Impact,
} from "./organization";

export type DepartmentReceipt = Directory & {
  applied: false;
  createdDepartmentId?: string;
  preview: Directory["preview"] & { stationId: string; applied: false };
};

// 接口与持久化历史可能使用不同的对象键顺序。数组保留目录、动作和人员的既有顺序。
function equal(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left))
    return Array.isArray(right) && left.length === right.length && left.every((v, i) => equal(v, right[i]));
  return (
    !Array.isArray(right) &&
    Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(([key, value]) => Object.hasOwn(right, key) && equal(value, Reflect.get(right, key)))
  );
}

function knownAccess(data: Directory, access: Access | undefined) {
  return (
    typeof access?.reason === "string" &&
    Array.isArray(access.permissions) &&
    access.permissions.every((value) => typeof value === "string") &&
    Array.isArray(access.sourceIds) &&
    access.sourceIds.every((id) => data.departments.some((d) => d.id === id)) &&
    Array.isArray(access.roleIds) &&
    access.roleIds.every((id) => data.roles.some((r) => r.id === id))
  );
}

function validImpact(data: Directory, row: Impact | null) {
  return (
    !!row &&
    data.users.some((person) => person.id === row.userId) &&
    knownAccess(data, row.before) &&
    knownAccess(data, row.after) &&
    typeof row.pending === "boolean" &&
    typeof row.change === "string" &&
    Object.hasOwn(changes, row.change) &&
    equal(
      row.addedPermissions,
      row.after.permissions.filter((code) => !row.before.permissions.includes(code)),
    ) &&
    equal(
      row.removedPermissions,
      row.before.permissions.filter((code) => !row.after.permissions.includes(code)),
    )
  );
}

export function matchesDepartmentPreview(
  data: Directory,
  body: DepartmentForm,
  item: Department | undefined,
  result: DepartmentPreview | null,
) {
  const { version, sort, ...fields } = body;
  const id = item?.id ?? `${data.stationId}-DV${version + 1}`;
  return (
    result?.stationId === data.stationId &&
    result.applied === false &&
    result.version === version &&
    version === data.version &&
    result.created === !item &&
    result.departmentId === id &&
    equal(result.before, item ?? null) &&
    equal(
      data.departments.find((d) => d.id === id),
      item,
    ) &&
    equal(result.after, { id, ...fields, ...(sort != null && { sort }) }) &&
    Array.isArray(result.users) &&
    result.users.every((row) => {
      if (!validImpact(data, row)) return false;
      const current = data.preview.users.find((u) => u.userId === row.userId);
      return current?.pending === row.pending && equal(current.after, row.before) && !equal(row.before, row.after);
    }) &&
    new Set(result.users.map((row) => row.userId)).size === result.users.length
  );
}

export function matchesDepartmentDirectory(
  data: Directory,
  trial: DepartmentPreview,
  next: DepartmentReceipt | null,
  receipt: boolean,
) {
  if (
    next?.stationId !== data.stationId ||
    next.departmentEditing !== true ||
    next.applied !== false ||
    next.version !== data.version + 1 ||
    next.createdDepartmentId !== (receipt && trial.created ? trial.departmentId : undefined) ||
    next.preview?.version !== next.version ||
    next.preview.stationId !== data.stationId ||
    next.preview.applied !== false ||
    !validTree(next.departments, data.stationId) ||
    next.ownerDepartmentId !== data.ownerDepartmentId ||
    next.savedAt !== data.savedAt ||
    !equal(data.draft, next.draft) ||
    !equal(data.baseline, next.baseline) ||
    !equal(data.users, next.users) ||
    !equal(data.roles, next.roles) ||
    !equal(data.menus, next.menus)
  )
    return false;
  const expected = new Map(data.departments.map((row) => [row.id, row]));
  expected.set(trial.departmentId, trial.after);
  if (next.departments.length !== expected.size || next.departments.some((row) => !equal(row, expected.get(row.id))))
    return false;

  // 目录中的 before 是新树下的样例基准。只拿同一份已存方案的 after 与本次试算比对。
  const { users, departmentSources, counts } = next.preview;
  if (
    !Array.isArray(users) ||
    users.length !== data.users.length ||
    !users.every((row) => validImpact(next, row)) ||
    !counts ||
    !departmentSources ||
    next.departments.some(
      (d) => !Array.isArray(departmentSources[d.id]) || departmentSources[d.id].some((id) => !expected.has(id)),
    )
  )
    return false;
  const totals = { added: 0, removed: 0, changed: 0, unchanged: 0 };
  for (const row of users) totals[row.change]++;
  if (!equal(counts, totals)) return false;
  const byId = new Map(users.map((row) => [row.userId, row]));
  return data.preview.users.every((old) => {
    const actual = byId.get(old.userId);
    const proposed = trial.users.find((item) => item.userId === old.userId);
    return !!actual && actual.pending === old.pending && equal(actual.after, proposed?.after ?? old.after);
  });
}

export function matchesDepartmentHistory(entries: Adjustment[], trial: DepartmentPreview) {
  if (!Array.isArray(entries)) return false;
  const rows = entries.filter((entry) => entry && entry.version === trial.version + 1);
  const entry = rows[0];
  return (
    rows.length === 1 &&
    validEntry(entry, trial.stationId) &&
    entry.kind === "department" &&
    entry.subjectId === trial.departmentId &&
    equal(entry.impact, trial)
  );
}
