export type ModelSetting = {
  stationId: string;
  model: string;
  type: string;
  manufacturer: string;
  deviceIds: string[];
  status: "pending" | "enabled" | "disabled" | "conflict";
  version: number;
  note: string;
  reason: string;
  at: string | null;
  role: "operator" | null;
};

export type ModelConfirmation = {
  model: string;
  type: string;
  manufacturer: string;
  settingVersion: number;
  registerVersion: number;
  at: string;
  role: "operator";
};

export const modelStatusLabels: Record<ModelSetting["status"], string> = {
  pending: "未设置",
  enabled: "已启用",
  disabled: "已停用",
  conflict: "资料冲突",
};

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" && value === value.trim();
}

function validRevision(row: ModelSetting) {
  if (row.version === 0) {
    return (
      row.status !== "enabled" &&
      row.status !== "disabled" &&
      row.at === null &&
      row.role === null &&
      row.note === "" &&
      row.reason === ""
    );
  }
  return (
    row.status !== "pending" &&
    Number.isSafeInteger(row.version) &&
    row.version > 0 &&
    row.role === "operator" &&
    hasText(row.reason) &&
    hasText(row.at) &&
    Number.isFinite(Date.parse(row.at))
  );
}

// 站点间可能同型号。同站重复行或设备归属不唯一时，不代替用户选择任意一条。
export function settingFor(
  rows: (ModelSetting | null)[] | undefined,
  stationId: string,
  model: string,
): ModelSetting | undefined {
  if (!Array.isArray(rows) || !hasText(stationId) || !hasText(model)) return;
  const matches = rows.filter((row): row is ModelSetting => row?.stationId === stationId && row.model === model);
  if (matches.length !== 1) return;
  const [row] = matches;
  if (
    typeof row.status !== "string" ||
    !Object.hasOwn(modelStatusLabels, row.status) ||
    typeof row.note !== "string" ||
    !validRevision(row) ||
    !Array.isArray(row.deviceIds) ||
    !row.deviceIds.length ||
    !row.deviceIds.every(hasText) ||
    new Set(row.deviceIds).size !== row.deviceIds.length ||
    rows.some(
      (other) =>
        other !== row &&
        other?.stationId === stationId &&
        Array.isArray(other.deviceIds) &&
        other.deviceIds.some((id: string) => row.deviceIds.includes(id)),
    )
  )
    return;
  if (
    row.status === "conflict"
      ? row.type !== "" || row.manufacturer !== ""
      : !hasText(row.type) || !hasText(row.manufacturer)
  )
    return;
  return row;
}

export type CatalogDevice = { id: string; model: string; type: string; manufacturer: string };

export function matchesDevice(setting: ModelSetting, device: CatalogDevice) {
  return (
    setting.status !== "conflict" &&
    setting.model === device.model &&
    setting.type === device.type &&
    setting.manufacturer === device.manufacturer &&
    setting.deviceIds.includes(device.id)
  );
}

export function validConfirmation(value: ModelConfirmation | undefined, version: number): value is ModelConfirmation {
  return (
    !!value &&
    hasText(value.model) &&
    hasText(value.type) &&
    hasText(value.manufacturer) &&
    Number.isSafeInteger(value.settingVersion) &&
    value.settingVersion > 0 &&
    Number.isSafeInteger(value.registerVersion) &&
    value.registerVersion > 0 &&
    value.registerVersion <= version &&
    value.role === "operator" &&
    hasText(value.at) &&
    Number.isFinite(Date.parse(value.at))
  );
}
