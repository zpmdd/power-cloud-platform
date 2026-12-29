import { disableReasons, validTree } from "./department-model";
import {
  type ArchiveGroup,
  type ArchiveStatus,
  ancestry,
  type Department,
  type Directory,
  type DirectoryReceipt,
  type Named,
  type ProfileRole,
} from "./organization";

export type ArchiveTarget = { group: ArchiveGroup; id: string };
export type ArchiveAction = "archive" | "restore";
export type ArchiveEvent = ArchiveTarget & {
  version: number;
  action: ArchiveAction;
  at: string;
  reason: string;
  item: Department | ProfileRole;
  parentPath: Named[];
};
type ArchiveHistory = ArchiveTarget & {
  stationId: string;
  version: number;
  fictional: true;
  applied: false;
  events: ArchiveEvent[];
};

const groups = ["departments", "roles"] as const;
const text = (value: unknown): value is string => typeof value === "string" && !!value.trim();

function emptyRole(row: ProfileRole) {
  return (
    row.catalogOnly === true &&
    row.assignable === false &&
    row.scope === "CUSTOM" &&
    Array.isArray(row.permissions) &&
    !row.permissions.length &&
    Array.isArray(row.departmentIds) &&
    !row.departmentIds.length
  );
}

// 一个组织版次只能对应一个对象的事件。缺状态不能补成现行，停用也不能替代留档。
export function validArchiveCatalog(data: Directory) {
  const catalog = data.catalogArchive;
  if (catalog === undefined) return true;
  if (!catalog || !Number.isSafeInteger(data.version) || data.version < 1 || catalog.supported !== true) return false;
  const versions = new Set<number>();
  for (const group of groups) {
    const rows = data[group];
    const statuses = catalog[group];
    if (!Array.isArray(statuses) || !Array.isArray(rows) || statuses.length !== rows.length) return false;
    const byId = new Map(rows.map((row) => [row?.id, row]));
    for (const status of statuses) {
      const row = byId.get(status?.id);
      if (
        !row ||
        !text(row.id) ||
        typeof status.archived !== "boolean" ||
        !Array.isArray(status.blockedBy) ||
        !status.blockedBy.every(text)
      )
        return false;
      byId.delete(status.id);
      const version = status.lastVersion;
      if (version !== null) {
        if (!Number.isSafeInteger(version) || version < 1 || version > data.version || versions.has(version))
          return false;
        versions.add(version);
      }
      if (
        status.archived &&
        (version === null ||
          ("parentId" in row
            ? !row.parentId || row.enabled !== false || data.departments.some((child) => child.parentId === row.id)
            : !emptyRole(row)))
      )
        return false;
    }
  }
  return true;
}

export function catalogRows<G extends ArchiveGroup>(
  data: Directory,
  group: G,
  archived = false,
  rows: Directory[G] = data[group],
): Directory[G] {
  if (!data.catalogArchive && !archived) return rows;
  const ids = new Set(data.catalogArchive?.[group].filter((s) => s.archived === archived).map((s) => s.id));
  return rows.filter((row) => ids.has(row.id)) as Directory[G];
}

// 原位刷新可能收到旧版目录。列表标题、操作和行使用同一个实际显示范围。
export function catalogView<G extends ArchiveGroup>(
  data: Directory,
  group: G,
  requested: boolean,
  rows: Directory[G] = data[group],
) {
  const archived = requested && data.catalogArchive?.supported === true;
  return { archived, rows: catalogRows(data, group, archived, rows) };
}

export function archiveStatus(data: Directory, { group, id }: ArchiveTarget): ArchiveStatus | undefined {
  return data.catalogArchive?.[group].find((status) => status.id === id);
}

export function archiveReasons(data: Directory, target: ArchiveTarget): string[] {
  const { group, id } = target;
  const status = archiveStatus(data, target);
  if (!status) return ["目录留档状态待核对"];
  // 独立选站草案是否存在由服务判定，包括已存为空的记录。这里不查选站内容。
  if (status.blockedBy.length) return status.blockedBy;
  if (group === "departments") {
    const item = data.departments.find((row) => row.id === id);
    if (!item?.parentId) return ["根部门或上级未确认"];
    if (item.enabled !== false) return ["仅已停用的叶部门可留档"];
    const parent = data.departments.find((row) => row.id === item.parentId);
    if (!parent?.enabled || archiveStatus(data, { group, id: parent.id })?.archived !== false)
      return ["原上级不在现行启用目录"];
    return disableReasons(data, id);
  }
  const item = data.roles.find((row) => row.id === id);
  if (item?.catalogOnly !== true) return ["内置角色或未确认自建来源"];
  if (item.assignable) return ["仍允许新分配"];
  if (!emptyRole(item)) return ["角色有动作、数据范围或定义未确认"];
  if (data.users.some((profile) => profile.roleIds.includes(id))) return ["仍有档案引用（含停用档案）"];
  if (data.baseline.roleIds.includes(id) || data.draft?.roleIds.includes(id)) return ["样例基准或已存组织草案引用"];
  return [];
}

export function archivePath(data: Directory, target: ArchiveTarget): Named[] {
  if (target.group !== "departments") return [];
  const item = data.departments.find((row) => row.id === target.id);
  if (!item) return [];
  const byId = new Map(data.departments.map(({ id, name }) => [id, { id, name }]));
  return ancestry(data.departments, item).flatMap((id) => byId.get(id) ?? []);
}

export function archivePathLabel(path: Named[]) {
  return path.map((parent) => `${parent.name}（${parent.id}）`).join(" / ") || "无上级";
}

export function validReason(reason: string) {
  return text(reason) && reason === reason.trim() && [...reason].length <= 200;
}

// 比较冻结原件，忽略 JSON 对象的键顺序，保留数组顺序。
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]));
  return (
    !Array.isArray(b) &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([k, v]) => Object.hasOwn(b, k) && equal(v, Reflect.get(b, k)))
  );
}

function validEvent(event: ArchiveEvent | null, target: ArchiveTarget) {
  if (
    event?.group !== target.group ||
    event.id !== target.id ||
    !event.item ||
    event.item.id !== target.id ||
    !Number.isSafeInteger(event.version) ||
    event.version < 1 ||
    !validReason(event.reason) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(event.at) ||
    !Number.isFinite(Date.parse(event.at)) ||
    !text(event.item.name) ||
    !text(event.item.code) ||
    !Array.isArray(event.parentPath)
  )
    return false;
  const item = event.item;
  if (target.group === "roles")
    return "assignable" in item && emptyRole(item) && text(item.createdAt) && !event.parentPath.length;
  return (
    "parentId" in item &&
    item.enabled === false &&
    text(item.kind) &&
    text(item.parentId) &&
    event.parentPath.at(-1)?.id === item.parentId &&
    event.parentPath.every((parent) => !!parent && text(parent.id) && text(parent.name))
  );
}

export function readArchiveHistory(value: unknown, data: Directory, target: ArchiveTarget): ArchiveEvent[] | undefined {
  const history = value as ArchiveHistory | null;
  const status = archiveStatus(data, target);
  if (
    !status ||
    history?.stationId !== data.stationId ||
    history.version !== data.version ||
    history.fictional !== true ||
    history.applied !== false ||
    history.id !== target.id ||
    history.group !== target.group ||
    !Array.isArray(history.events) ||
    (history.events[0]?.version ?? null) !== status.lastVersion
  )
    return;
  let archived = status.archived;
  let newer = data.version + 1;
  for (const event of history.events) {
    if (!validEvent(event, target) || event.version >= newer || event.action !== (archived ? "archive" : "restore"))
      return;
    archived = !archived;
    newer = event.version;
  }
  if (archived) return;
  return history.events;
}

export function archiveSnapshot(value: unknown, original: Directory) {
  const row = value as DirectoryReceipt | null;
  const preview = row?.preview;
  if (
    !row ||
    row.stationId !== original.stationId ||
    row.fictional !== true ||
    row.applied !== false ||
    !row.catalogArchive ||
    row.version < original.version ||
    !validArchiveCatalog(row) ||
    !preview ||
    preview.version !== row.version ||
    !("stationId" in preview) ||
    preview.stationId !== row.stationId ||
    !("applied" in preview) ||
    preview.applied !== false ||
    !Array.isArray(preview.users) ||
    !Array.isArray(row.users) ||
    !Array.isArray(row.menus) ||
    !validTree(row.departments, row.stationId) ||
    "createdDepartmentId" in row ||
    "createdRoleId" in row ||
    "createdUserId" in row
  )
    return;
  return row;
}

function matchesOriginal(data: Directory, target: ArchiveTarget, event: ArchiveEvent) {
  return equal(
    event.item,
    data[target.group].find((row) => row.id === target.id),
  );
}

export function retainedItem(data: Directory, target: ArchiveTarget, events: ArchiveEvent[]) {
  return !archiveStatus(data, target)?.archived || (!!events[0] && matchesOriginal(data, target, events[0]));
}

export function readArchiveReceipt(
  value: unknown,
  original: Directory,
  target: ArchiveTarget,
  action: ArchiveAction,
  reason: string,
) {
  const next = archiveSnapshot(value, original);
  const event = (value as { archiveEvent?: ArchiveEvent } | null)?.archiveEvent;
  if (
    !next ||
    next.version !== original.version + 1 ||
    !event ||
    !validEvent(event, target) ||
    event.version !== next.version ||
    event.action !== action ||
    event.reason !== reason ||
    !matchesOriginal(original, target, event) ||
    !equal(event.parentPath, archivePath(original, target)) ||
    !matchesChange(next, original, event)
  )
    return;
  return event;
}

function matchesChange(next: Directory, original: Directory, event: ArchiveEvent) {
  // 依赖原因可能独立更新，其他条目的留档状态和末次事件版号不能随本次动作改变。
  if (!original.catalogArchive || !next.catalogArchive) return false;
  for (const group of groups) {
    const byId = new Map(next.catalogArchive[group].map((row) => [row.id, row]));
    for (const before of original.catalogArchive[group]) {
      const after = byId.get(before.id);
      if (!after) return false;
      if (group === event.group && before.id === event.id) {
        if (
          after.archived === before.archived ||
          after.archived !== (event.action === "archive") ||
          after.lastVersion !== event.version
        )
          return false;
      } else if (after.archived !== before.archived || after.lastVersion !== before.lastVersion) return false;
    }
  }
  return (
    ["departments", "roles", "users", "menus", "ownerDepartmentId", "baseline", "draft", "savedAt"] as const
  ).every((key) => equal(next[key], original[key]));
}

export function verifiedArchive(
  original: Directory,
  receipt: ArchiveEvent,
  latest: Directory,
  events: ArchiveEvent[],
  prior: ArchiveEvent[],
) {
  return (
    latest.version === receipt.version && equal(events, [receipt, ...prior]) && matchesChange(latest, original, receipt)
  );
}
