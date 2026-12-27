import { type ModelSetting as CatalogSetting, settingFor } from "../_components/asset-model";
import type { Model } from "./assets";

export type ModelSetting = CatalogSetting & { registeredManufacturerName?: string };

export type SettingsResource = {
  data?: ModelSetting[];
  error?: string;
  reload: () => void;
  replace: (rows: ModelSetting[]) => void;
};

type ModelIdentity = Pick<Model, "model" | "type" | "manufacturer" | "deviceIds">;
export type RegistrationStatus = "enabled" | "disabled";
export type SettingChange = Pick<
  ModelSetting,
  "version" | "type" | "manufacturer" | "registeredManufacturerName" | "note" | "reason"
> & {
  enabled: boolean;
};

export function validRegisteredName(name: unknown) {
  return typeof name === "string" && Array.from(name).length <= 100 && !/[\r\n\u2028\u2029]/u.test(name);
}

function validNameSnapshot({ registeredManufacturerName: name, version }: ModelSetting) {
  return name === undefined || (version > 0 && validRegisteredName(name) && name === name.trim());
}

export function registeredNameText(setting: ModelSetting | undefined, settings?: SettingsResource) {
  if (!setting) {
    if (settings?.error) return "暂不可用";
    return settings?.data === undefined ? "读取中…" : "待核对";
  }
  if (setting.status === "conflict") return "待核对";
  return setting.registeredManufacturerName ? setting.registeredManufacturerName : "未登记";
}

// 列表只含当前筛选的设备，详情和保存回执须核对本站该型号的全部设备。
export function registrationFor(
  rows: ModelSetting[] | undefined,
  stationId: string,
  model: ModelIdentity,
  scope: "filtered" | "station",
) {
  const setting: ModelSetting | undefined = settingFor(rows, stationId, model.model);
  if (!setting || !validNameSnapshot(setting) || !Array.isArray(model.deviceIds) || !model.deviceIds.length) return;
  if (setting.status !== "conflict" && (setting.type !== model.type || setting.manufacturer !== model.manufacturer))
    return;
  const ids = new Set(model.deviceIds);
  if (ids.size !== model.deviceIds.length || (scope === "station" && ids.size !== setting.deviceIds.length)) return;
  if (!model.deviceIds.every((id) => setting.deviceIds.includes(id))) return;
  return setting;
}

export function settingChange(
  current: ModelSetting,
  status: RegistrationStatus | undefined,
  note: string,
  reason: string,
  registeredName = current.registeredManufacturerName ?? "",
): SettingChange | undefined {
  if (current.status === "conflict" || !status) return;
  const text = note.trim();
  const why = reason.trim();
  if (!why || Array.from(why).length > 200 || Array.from(text).length > 300) return;
  const name = registeredName.trim();
  const renamed = name !== (current.registeredManufacturerName ?? "");
  if (!validRegisteredName(name) || (current.status === status && current.note === text && !renamed)) return;
  return {
    version: current.version,
    type: current.type,
    manufacturer: current.manufacturer,
    ...(renamed ? { registeredManufacturerName: name } : {}),
    enabled: status === "enabled",
    note: text,
    reason: why,
  };
}

export function verifiedSetting(current: ModelSetting, change: SettingChange, receipt: ModelSetting | null) {
  if (!receipt) return;
  const saved = registrationFor([receipt], current.stationId, current, "station");
  if (
    saved &&
    saved.status === (change.enabled ? "enabled" : "disabled") &&
    saved.version === change.version + 1 &&
    (saved.registeredManufacturerName ?? "") ===
      (change.registeredManufacturerName ?? current.registeredManufacturerName ?? "") &&
    saved.note === change.note &&
    saved.reason === change.reason
  )
    return saved;
}

// 每个历史版本冻结当时的设备清单，不能套用当前清单或对整段历史作型号唯一性检查。
export function validSettingHistory(rows: ModelSetting[], stationId: string, model: string) {
  return (
    Array.isArray(rows) &&
    rows.every((row, index) => {
      const snapshot = settingFor([row], stationId, model);
      return (
        snapshot &&
        validNameSnapshot(snapshot) &&
        (snapshot.status === "enabled" || snapshot.status === "disabled") &&
        snapshot.version === rows.length - index
      );
    })
  );
}
