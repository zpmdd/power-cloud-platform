import { type ModelSetting, settingFor } from "../_components/asset-model";
import type { Model } from "./assets";

export type SettingsResource = {
  data?: ModelSetting[];
  error?: string;
  reload: () => void;
  replace: (rows: ModelSetting[]) => void;
};

type ModelIdentity = Pick<Model, "model" | "type" | "manufacturer" | "deviceIds">;
export type RegistrationStatus = "enabled" | "disabled";
export type SettingChange = Pick<ModelSetting, "version" | "type" | "manufacturer" | "note" | "reason"> & {
  enabled: boolean;
};

// 列表只含当前筛选的设备，详情和保存回执须核对本站该型号的全部设备。
export function registrationFor(
  rows: ModelSetting[] | undefined,
  stationId: string,
  model: ModelIdentity,
  scope: "filtered" | "station",
) {
  const setting = settingFor(rows, stationId, model.model);
  if (!setting || !Array.isArray(model.deviceIds) || !model.deviceIds.length) return;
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
): SettingChange | undefined {
  if (current.status === "conflict" || !status) return;
  const text = note.trim();
  const why = reason.trim();
  if (!why || Array.from(why).length > 200 || Array.from(text).length > 300) return;
  if (current.status === status && current.note === text) return;
  return {
    version: current.version,
    type: current.type,
    manufacturer: current.manufacturer,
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
        (snapshot.status === "enabled" || snapshot.status === "disabled") &&
        snapshot.version === rows.length - index
      );
    })
  );
}
