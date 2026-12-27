import type { Role } from "@/lib/power";

import type { Department, Directory, Named } from "./organization";

export type DepartmentForm = Omit<Department, "id" | "parentId"> & { parentId: string; version: number };
export const departmentKinds = ["项目部", "部门", "班组"];

function validSort(value: Department["sort"]) {
  return value == null || (Number.isSafeInteger(value) && value >= 0);
}

// 仅重排部门表的同级行，保留同序及未填项的原相对顺序，不重排共享目录。
export function departmentRows(rows: Department[]) {
  if (!rows.some((row) => row.sort != null)) return rows;
  const children = new Map<string | null, Department[]>();
  for (const row of rows) {
    const siblings = children.get(row.parentId);
    if (siblings) siblings.push(row);
    else children.set(row.parentId, [row]);
  }
  const result: Department[] = [];
  const unset = Number.MAX_SAFE_INTEGER + 1;
  const stack = children.get(null) ?? [];
  while (stack.length) {
    const row = stack.pop();
    if (!row) break;
    result.push(row);
    const branch = children.get(row.id);
    if (branch) {
      branch.sort((a, b) => (a.sort ?? unset) - (b.sort ?? unset));
      for (let i = branch.length - 1; i >= 0; i--) stack.push(branch[i]);
    }
  }
  return result;
}

export function canEditDepartments(data: Directory, stationId: string, role: Role, readOnly = false) {
  return role === "operator" && !readOnly && stationId === data.stationId && data.departmentEditing === true;
}

export function validTree(rows: (Department | null)[], stationId: string) {
  if (!Array.isArray(rows) || !rows.length || rows[0]?.parentId !== null) return false;
  const seen = new Set<string>();
  for (const row of rows) {
    if (
      !row ||
      typeof row.id !== "string" ||
      !row.id.startsWith(`${stationId}-`) ||
      seen.has(row.id) ||
      typeof row.enabled !== "boolean" ||
      typeof row.name !== "string" ||
      typeof row.kind !== "string" ||
      typeof row.code !== "string" ||
      !validSort(row.sort) ||
      (seen.size && (!row.parentId || !seen.has(row.parentId)))
    )
      return false;
    seen.add(row.id);
  }
  return true;
}

// 按档案编号向上累计。主职和兼职的共同祖先只计一次，停用人员仍保留归属。
export function departmentMembers({ departments, users }: Pick<Directory, "departments" | "users">) {
  const parents = new Map(departments.map((row) => [row.id, row.parentId]));
  const members = new Map(departments.map((row) => [row.id, new Set<string>()]));
  for (const user of users) {
    for (const start of [user.primaryDepartmentId, ...user.otherDepartmentIds]) {
      let id: string | null | undefined = start;
      while (id) {
        const ids = members.get(id);
        if (!ids || ids.has(user.id)) break;
        ids.add(user.id);
        id = parents.get(id);
      }
    }
  }
  return members;
}

export function namedId(list: Named[], id: string) {
  const row = list.find((item) => item.id === id);
  return row ? `${row.name}（${id}）` : id;
}

// 本站目录父级在前。一次遍历排除自身及整支下级，不依赖层数、名称或编码前缀。
function subtree(rows: Department[], id: string) {
  const ids = new Set([id]);
  for (const row of rows) {
    if (row.parentId && ids.has(row.parentId)) ids.add(row.id);
  }
  return ids;
}

export function parentOptions(rows: Department[], item?: Department) {
  const blocked = item && subtree(rows, item.id);
  return rows.filter((row) => row.enabled && !blocked?.has(row.id));
}

export function disableReasons(data: Directory, id: string) {
  const reasons: string[] = [];
  if (data.departments.some((d) => d.parentId === id)) reasons.push("下级部门");
  if (data.users.some((u) => u.primaryDepartmentId === id || u.otherDepartmentIds.includes(id))) {
    reasons.push("主职或兼职档案（含停用档案）");
  }
  if (data.ownerDepartmentId === id) reasons.push("本站管理部门");
  if (data.roles.some((r) => r.departmentIds.includes(id))) reasons.push("角色范围");
  if (data.baseline.departmentIds.includes(id)) reasons.push("样例基准");
  if (data.draft?.departmentIds.includes(id)) reasons.push("已保存授权草案");
  return reasons;
}

export function departmentForm(version: number, item?: Department, parentId = ""): DepartmentForm {
  return {
    version,
    name: item?.name ?? "",
    code: item?.code ?? "",
    kind: item?.kind ?? "部门",
    parentId: item?.parentId ?? parentId,
    ...(item?.sort != null && { sort: item.sort }),
    enabled: item?.enabled ?? true,
  };
}

export function sameFields(a: DepartmentForm, b: Omit<Department, "id">) {
  return (
    a.name === b.name &&
    a.code === b.code &&
    a.kind === b.kind &&
    a.parentId === b.parentId &&
    a.enabled === b.enabled &&
    (a.sort ?? null) === (b.sort ?? null)
  );
}

export function checkDepartment(data: Directory, form: DepartmentForm, item?: Department) {
  const name = form.name.trim();
  const code = form.code.trim();
  const body = { ...form, name, code: code.toUpperCase() };
  const parents = parentOptions(data.departments, item);
  const blocked = item ? disableReasons(data, item.id) : [];
  const others = data.departments.filter((row) => row.id !== item?.id);
  let error = "";
  if (form.version !== data.version) error = "本站目录已更新，请重新加载。";
  else if (item && (!item.parentId || !data.departments.some((row) => row.id === item.id)))
    error = "只能修改本站非根部门。";
  else if (!name || [...name].length > 24 || /[\p{C}\p{Z}]/u.test(name.replaceAll(" ", "")))
    error = "请填写 1 至 24 个可见字符的虚构部门名称。";
  else if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(code))
    error = "类别编码须以英文字母开头，限 32 位字母、数字、下划线或短横线。";
  else if (!departmentKinds.includes(body.kind)) error = "请选择部门类型。";
  else if (!validSort(body.sort)) error = "同级排序请填写非负整数，最大为 9007199254740991，或留空。";
  else if (!parents.some((row) => row.id === body.parentId)) error = "请选择本站已启用的上级，不能选本部门及其下级。";
  else if (body.code !== item?.code && others.some((row) => row.code.toUpperCase() === body.code))
    error = "本站已占用该类别编码，停用部门也保留编码。";
  else if (others.some((row) => row.parentId === body.parentId && row.name.trim() === name))
    error = "该上级下已有同名部门，请修改名称或上级。";
  else if (!body.enabled && blocked.length) error = "存在引用，无法停用。";
  else if (item && sameFields(body, item)) error = "尚未修改部门资料。";
  return { body, parents, blocked, error };
}

export function movedTree(data: Directory, after: Department) {
  const rows = data.departments.map((row) => (row.id === after.id ? after : row));
  const branch = subtree(data.departments, after.id);
  const children = rows.filter((row) => row.id !== after.id && branch.has(row.id));
  return { rows, children };
}
