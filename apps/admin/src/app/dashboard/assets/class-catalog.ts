import type { AssetType, ModelClass } from "./assets";

export type ClassNode = Required<ModelClass>;
export type ClassRevision = ClassNode & {
  previousName: string | null;
  reason: string;
  role: "operator";
  at: string;
};

const markers = ["stationId", "custom", "version", "catalogVersion"] as const;
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const clean = (value: unknown): value is string =>
  typeof value === "string" && value.trim() === value && !/\p{C}/u.test(value) && /[^\s\p{M}]/u.test(value);

// 非空白的格式控制字符（包括 BOM）应提示用户删除，不能随 trim 一起悄悄去掉。
export function trimClassText(value: string) {
  return value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
}

export function classText(value: string, limit: number) {
  return clean(value) && Array.from(value).length <= limit;
}

// 服务端仍做完整 Unicode 大小写折叠判重。
const nameKey = (name: string) => name.normalize("NFKC").toLowerCase().replaceAll("ß", "ss").replaceAll("ς", "σ");

// 按本站完整目录识别易混名称。筛掉当前绑定或零设备组后，剩下的选项仍需要编号。
// 仅用于展示，既不改变原名，也不改变服务的判重规则。
export function classLabels(rows: ModelClass[]) {
  const first = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const row of rows) {
    const visible = nameKey(row.name)
      .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
      .replace(/\s+/gu, " ")
      .trim();
    const key = JSON.stringify([row.type, visible]);
    const id = first.get(key);
    if (id === undefined) first.set(key, row.id);
    else {
      ambiguous.add(id);
      ambiguous.add(row.id);
    }
  }
  return (row: ModelClass) => (ambiguous.has(row.id) ? `${row.name} · ${row.id}` : row.name);
}

export function sameClassName(rows: ModelClass[], type: string, name: string, except?: string) {
  return rows.find((row) => row.type === type && row.id !== except && nameKey(row.name) === nameKey(name));
}

export function versioned(rows: ModelClass[]): rows is ClassNode[] {
  return rows.length > 0 && rows[0].catalogVersion !== undefined;
}

// 不能用当前筛选的设备判断目录是否完整。预置目录每种类型一根、两个下级，本站无删除或迁移。
export function validCatalog(rows: ModelClass[], station: string, types: Pick<AssetType, "type">[]) {
  if (!Array.isArray(rows) || !rows.length || !Array.isArray(types) || !types.length) return false;
  const kinds = new Set(types.map((item) => item.type));
  if (!clean(station) || kinds.size !== types.length) return false;
  const ids = new Set<string>();
  const roots = new Map<string, string>();
  const preset = new Map<string, number>();
  const names = new Set<string>();
  const revision = rows[0]?.catalogVersion;
  let changes = 0;
  for (const row of rows) {
    if (
      !row ||
      !clean(row.id) ||
      !row.id.startsWith(`${station}-MC-`) ||
      ids.has(row.id) ||
      !classText(row.name, 40) ||
      !clean(row.type) ||
      !kinds.has(row.type)
    )
      return false;
    const name = JSON.stringify([row.type, nameKey(row.name)]);
    if (names.has(name)) return false;
    names.add(name);
    ids.add(row.id);
    if (revision === undefined) {
      if (markers.some((key) => Object.hasOwn(row, key))) return false;
    } else {
      if (
        row.stationId !== station ||
        !integer(revision) ||
        row.catalogVersion !== revision ||
        typeof row.custom !== "boolean" ||
        !integer(row.version) ||
        row.custom !== Boolean(row.version)
      )
        return false;
      changes += row.version;
    }
    if (row.parentId === null) {
      if (row.custom || roots.has(row.type)) return false;
      roots.set(row.type, row.id);
    } else if (!row.custom) {
      preset.set(row.type, (preset.get(row.type) ?? 0) + 1);
    }
  }
  if (changes !== (revision ?? 0) || roots.size !== kinds.size) return false;
  return rows.every(
    (row) => preset.get(row.type) === 2 && (row.parentId === null || row.parentId === roots.get(row.type)),
  );
}

export type ClassChange = {
  parent: ClassNode;
  original?: ClassNode;
  name: string;
  reason: string;
};

export function classBody({ parent, original, name, reason }: ClassChange) {
  const common = { catalogVersion: parent.catalogVersion, name, reason };
  return original ? { ...common, version: original.version } : { ...common, parentId: parent.id };
}

export function classReceipt(value: ClassNode | null, rows: ClassNode[], { parent, original, name }: ClassChange) {
  return (
    !!value &&
    value.custom === true &&
    value.stationId === parent.stationId &&
    value.parentId === parent.id &&
    value.type === parent.type &&
    value.name === name &&
    value.version === (original?.version ?? 0) + 1 &&
    value.catalogVersion === parent.catalogVersion + 1 &&
    clean(value.id) &&
    value.id.startsWith(`${parent.stationId}-MC-`) &&
    (original ? value.id === original.id : !rows.some((r) => r.id === value.id))
  );
}

export function validClassHistory(rows: (ClassRevision | null)[], group: ClassNode) {
  return (
    group.custom &&
    Array.isArray(rows) &&
    rows.length === group.version &&
    rows.every(
      (item, index) =>
        item?.id === group.id &&
        item.stationId === group.stationId &&
        item.type === group.type &&
        item.parentId === group.parentId &&
        item.custom === true &&
        item.version === group.version - index &&
        integer(item.catalogVersion) &&
        item.catalogVersion >= item.version &&
        (index === 0
          ? item.catalogVersion <= group.catalogVersion && item.name === group.name
          : item.catalogVersion < (rows[index - 1]?.catalogVersion ?? 0)) &&
        classText(item.name, 40) &&
        item.previousName === (rows[index + 1]?.name ?? null) &&
        item.name !== item.previousName &&
        item.role === "operator" &&
        classText(item.reason, 200) &&
        clean(item.at) &&
        Number.isFinite(Date.parse(item.at)),
    )
  );
}
